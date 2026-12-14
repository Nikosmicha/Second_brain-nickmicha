//! The AI model, running inside the app with llama.cpp (CPU only, offline).

use llama_cpp_2::context::params::LlamaContextParams;
use llama_cpp_2::llama_backend::LlamaBackend;
use llama_cpp_2::llama_batch::LlamaBatch;
use llama_cpp_2::model::params::LlamaModelParams;
use llama_cpp_2::model::LlamaModel;
use llama_cpp_2::sampling::LlamaSampler;
use serde::Serialize;
use std::num::NonZeroU32;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadResult {
    pub load_ms: f64,
    pub n_params: u64,
    pub size_bytes: u64,
    pub n_ctx_train: u32,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum StopReason {
    Eog,
    MaxTokens,
    Cancelled,
    ContextFull,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateStats {
    pub prompt_tokens: u32,
    pub generated_tokens: u32,
    pub prompt_ms: f64,
    pub generate_ms: f64,
    pub stopped_by: StopReason,
}

#[derive(Debug, Clone)]
pub struct GenerateOptions {
    pub max_tokens: u32,
    pub temperature: f32,
    pub seed: u32,
}

pub struct Loaded {
    pub file_name: String,
    pub model: LlamaModel,
    pub n_ctx: u32,
    pub n_threads: i32,
}

#[derive(Default)]
pub struct LlmState {
    backend: OnceLock<LlamaBackend>,
    pub loaded: Mutex<Option<Arc<Loaded>>>,
    pub cancel: Arc<AtomicBool>,
    /// One generation at a time.
    pub busy: Mutex<()>,
}

/// llama.cpp is built for CPUs with AVX2 on PCs. Without it the app would crash
/// on the first instruction, so we refuse to load instead.
pub fn check_cpu() -> Result<(), String> {
    #[cfg(target_arch = "x86_64")]
    {
        if !std::arch::is_x86_feature_detected!("avx2") {
            return Err("cpu_no_avx2".into());
        }
    }
    Ok(())
}

impl LlmState {
    pub fn backend(&self) -> Result<&LlamaBackend, String> {
        if let Some(b) = self.backend.get() {
            return Ok(b);
        }
        check_cpu()?;
        let mut backend = LlamaBackend::init().map_err(|e| format!("backend: {e}"))?;
        if !cfg!(debug_assertions) {
            backend.void_logs();
        }
        let _ = self.backend.set(backend);
        self.backend.get().ok_or_else(|| "backend not initialised".into())
    }
}

/// Threads for generation. Phones have big and little cores: 4 threads is a
/// good default there. PCs: physical cores, at most 8.
pub fn default_threads() -> i32 {
    let logical = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    let physical = sysinfo::System::physical_core_count().unwrap_or(logical);
    let n = if cfg!(target_os = "android") { logical.min(4) } else { physical.clamp(1, 8) };
    i32::try_from(n.max(1)).unwrap_or(4)
}

pub fn load(backend: &LlamaBackend, path: &Path, file_name: &str, n_ctx: u32, n_threads: i32) -> Result<(Loaded, LoadResult), String> {
    if !path.exists() {
        return Err(format!("model_not_found:{file_name}"));
    }
    let started = Instant::now();
    let params = LlamaModelParams::default();
    let model = LlamaModel::load_from_file(backend, path, &params).map_err(|e| format!("load: {e}"))?;
    let load_ms = started.elapsed().as_secs_f64() * 1000.0;
    let description = model.meta_val_str("general.name").unwrap_or_else(|_| file_name.to_string());
    let result = LoadResult {
        load_ms,
        n_params: model.n_params(),
        size_bytes: model.size(),
        n_ctx_train: model.n_ctx_train(),
        description,
    };
    let threads = if n_threads <= 0 { default_threads() } else { n_threads };
    let ctx = n_ctx.clamp(512, model.n_ctx_train().max(512));
    Ok((Loaded { file_name: file_name.to_string(), model, n_ctx: ctx, n_threads: threads }, result))
}

/// Runs the prompt and streams text pieces to `on_text`. Greek letters are
/// two bytes in UTF-8 and a token can end in the middle of one, so pieces go
/// through a streaming UTF-8 decoder.
pub fn generate(
    backend: &LlamaBackend,
    loaded: &Loaded,
    prompt: &str,
    options: &GenerateOptions,
    cancel: &AtomicBool,
    mut on_text: impl FnMut(&str),
) -> Result<GenerateStats, String> {
    let model = &loaded.model;
    let ctx_params = LlamaContextParams::default()
        .with_n_ctx(NonZeroU32::new(loaded.n_ctx))
        .with_n_batch(512)
        .with_n_threads(loaded.n_threads)
        .with_n_threads_batch(loaded.n_threads);
    let mut ctx = model.new_context(backend, ctx_params).map_err(|e| format!("context: {e}"))?;
    let vocab = model.vocab();

    let tokens = vocab.tokenize(prompt.as_bytes(), true, true);
    let n_ctx = ctx.n_ctx() as usize;
    if tokens.is_empty() {
        return Err("empty_prompt".into());
    }
    if tokens.len() + 16 >= n_ctx {
        return Err(format!("prompt_too_long:{}/{}", tokens.len(), n_ctx));
    }
    let max_new = (options.max_tokens as usize).min(n_ctx - tokens.len() - 1);

    let n_batch = (ctx.n_batch() as usize).max(1);
    let mut batch = LlamaBatch::new(n_batch, 1);
    let prompt_started = Instant::now();
    let last = tokens.len() - 1;
    for (chunk_index, chunk) in tokens.chunks(n_batch).enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Ok(GenerateStats {
                prompt_tokens: tokens.len() as u32,
                generated_tokens: 0,
                prompt_ms: prompt_started.elapsed().as_secs_f64() * 1000.0,
                generate_ms: 0.0,
                stopped_by: StopReason::Cancelled,
            });
        }
        batch.clear();
        for (i, token) in chunk.iter().enumerate() {
            let pos = chunk_index * n_batch + i;
            batch.add(*token, pos as i32, &[0], pos == last).map_err(|e| format!("batch: {e}"))?;
        }
        ctx.decode(&mut batch).map_err(|e| format!("decode: {e}"))?;
    }
    let prompt_ms = prompt_started.elapsed().as_secs_f64() * 1000.0;

    let mut sampler = if options.temperature <= 0.0 {
        LlamaSampler::chain_simple([
            LlamaSampler::penalties(model.n_vocab(), 64, 1.1, 0.0, 0.0),
            LlamaSampler::greedy(),
        ])
    } else {
        LlamaSampler::chain_simple([
            LlamaSampler::penalties(model.n_vocab(), 64, 1.1, 0.0, 0.0),
            LlamaSampler::top_k(40),
            LlamaSampler::top_p(0.9, 1),
            LlamaSampler::min_p(0.05, 1),
            LlamaSampler::temp(options.temperature),
            LlamaSampler::dist(options.seed),
        ])
    };

    let mut decoder = encoding_rs::UTF_8.new_decoder();
    let mut piece: Vec<u8> = Vec::with_capacity(32);
    let mut text = String::with_capacity(64);
    let mut position = tokens.len() as i32;
    let mut logits_index = batch.n_tokens() - 1;
    let mut generated: u32 = 0;
    let gen_started = Instant::now();

    let stopped_by = loop {
        if generated as usize >= max_new {
            break if max_new < options.max_tokens as usize { StopReason::ContextFull } else { StopReason::MaxTokens };
        }
        if cancel.load(Ordering::Relaxed) {
            break StopReason::Cancelled;
        }
        let token = sampler.sample(&ctx, logits_index);
        if vocab.is_eog(token) {
            break StopReason::Eog;
        }
        piece.clear();
        vocab.token_to_piece_into(token, &mut piece, false, None);
        text.clear();
        text.reserve(decoder.max_utf8_buffer_length(piece.len()).unwrap_or(piece.len() * 3 + 4));
        let _ = decoder.decode_to_string(&piece, &mut text, false);
        if !text.is_empty() {
            on_text(&text);
        }
        generated += 1;

        batch.clear();
        batch.add(token, position, &[0], true).map_err(|e| format!("batch: {e}"))?;
        position += 1;
        ctx.decode(&mut batch).map_err(|e| format!("decode: {e}"))?;
        logits_index = 0;
    };

    text.clear();
    text.reserve(8);
    let _ = decoder.decode_to_string(&[], &mut text, true);
    if !text.is_empty() {
        on_text(&text);
    }

    Ok(GenerateStats {
        prompt_tokens: tokens.len() as u32,
        generated_tokens: generated,
        prompt_ms,
        generate_ms: gen_started.elapsed().as_secs_f64() * 1000.0,
        stopped_by,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Real model test. Runs in CI with a small downloaded model:
    /// `SB_TEST_MODEL=/path/model.gguf cargo test -- --ignored llm_smoke`
    #[test]
    #[ignore = "needs a GGUF model file in SB_TEST_MODEL"]
    fn llm_smoke() {
        let path = std::env::var("SB_TEST_MODEL").expect("set SB_TEST_MODEL to a .gguf file");
        let state = LlmState::default();
        let backend = state.backend().expect("backend");
        let (loaded, info) = load(backend, Path::new(&path), "test.gguf", 2048, 0).expect("load");
        println!("loaded {} ({} params) in {:.0} ms", info.description, info.n_params, info.load_ms);

        let prompt = "<|im_start|>user\nΠοια είναι η πρωτεύουσα της Ελλάδας; Απάντησε με μία λέξη.<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n";
        let mut answer = String::new();
        let stats = generate(
            backend,
            &loaded,
            prompt,
            &GenerateOptions { max_tokens: 24, temperature: 0.0, seed: 1 },
            &AtomicBool::new(false),
            |t| answer.push_str(t),
        )
        .expect("generate");
        let tps = f64::from(stats.generated_tokens) / (stats.generate_ms / 1000.0).max(0.001);
        println!("answer: {answer:?}\nstats: {stats:?}\n{tps:.1} tokens/s");
        assert!(stats.prompt_tokens > 5);
        assert!(stats.generated_tokens > 0);
        assert!(!answer.trim().is_empty());
        assert!(answer.contains("Αθήν") || answer.to_lowercase().contains("athen"), "unexpected answer: {answer}");

        // Cancellation stops right away.
        let cancelled = generate(
            backend,
            &loaded,
            prompt,
            &GenerateOptions { max_tokens: 24, temperature: 0.7, seed: 7 },
            &AtomicBool::new(true),
            |_| {},
        )
        .expect("generate cancelled");
        assert_eq!(cancelled.stopped_by, StopReason::Cancelled);
    }
}
