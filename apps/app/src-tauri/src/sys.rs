//! Device information for the speed test screen and model advice.

use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SysInfo {
    pub os: String,
    pub arch: String,
    pub cpu_name: String,
    pub cpu_threads: usize,
    pub physical_cores: usize,
    pub total_ram_mb: u64,
    pub available_ram_mb: u64,
    pub cpu_features: Vec<String>,
    pub app_version: String,
}

pub fn info(app_version: &str) -> SysInfo {
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    let (total, available, cpu_name) = match sysinfo::System::new() {
        Ok(mut s) => {
            s.refresh_memory();
            s.refresh_cpu_all();
            let name = s.cpus().first().map(|c| c.brand().trim().to_string()).unwrap_or_default();
            (s.total_memory(), s.available_memory(), name)
        }
        Err(_) => (0, 0, String::new()),
    };
    SysInfo {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        cpu_name: if cpu_name.is_empty() { "unknown".into() } else { cpu_name },
        cpu_threads: threads,
        physical_cores: sysinfo::System::physical_core_count().unwrap_or(threads),
        total_ram_mb: total / 1_048_576,
        available_ram_mb: available / 1_048_576,
        cpu_features: cpu_features(),
        app_version: app_version.to_string(),
    }
}

#[cfg(target_arch = "x86_64")]
fn cpu_features() -> Vec<String> {
    let mut f = Vec::new();
    macro_rules! check {
        ($($name:tt),*) => { $( if std::arch::is_x86_feature_detected!($name) { f.push($name.to_string()); } )* };
    }
    check!("sse4.2", "avx", "avx2", "fma", "f16c", "avx512f");
    f
}

#[cfg(target_arch = "aarch64")]
fn cpu_features() -> Vec<String> {
    // On Android/Linux the kernel lists them; dotprod (asimddp) and i8mm make models much faster.
    let wanted = ["asimd", "asimddp", "i8mm", "sve", "sve2", "bf16", "asimdhp"];
    std::fs::read_to_string("/proc/cpuinfo")
        .ok()
        .and_then(|text| {
            text.lines()
                .find(|l| l.starts_with("Features"))
                .map(|l| l.split(':').nth(1).unwrap_or("").split_whitespace().map(str::to_string).collect::<Vec<_>>())
        })
        .map(|have| wanted.iter().filter(|w| have.iter().any(|h| h == *w)).map(|w| w.to_string()).collect())
        .unwrap_or_default()
}

#[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
fn cpu_features() -> Vec<String> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    #[test]
    fn reports_something_sensible() {
        let i = super::info("test");
        assert!(i.cpu_threads >= 1);
        assert!(i.total_ram_mb > 0);
        assert_eq!(i.app_version, "test");
    }
}
