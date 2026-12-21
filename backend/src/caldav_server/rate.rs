//! Requests per app password on the CalDAV server: a token bucket of
//! [`BURST`] requests refilled over [`WINDOW`] (a first DAVx⁵ sync of three
//! calendars is about ten requests). Over it: 429 with Retry-After. Kept in
//! memory; failures are limited separately (per address, `app_tokens`).

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const BURST: f64 = 300.0;
pub const WINDOW: Duration = Duration::from_secs(300);

#[derive(Default)]
pub struct Buckets {
    map: Mutex<HashMap<String, (f64, Instant)>>,
}

impl Buckets {
    /// Takes one request from the token's bucket; `false`: none left.
    pub fn take(&self, token_id: &str) -> bool {
        self.take_at(token_id, Instant::now())
    }

    fn take_at(&self, token_id: &str, now: Instant) -> bool {
        let mut map = self.map.lock().unwrap_or_else(|e| e.into_inner());
        if map.len() > 10_000 {
            map.retain(|_, (_, at)| now.duration_since(*at) < WINDOW);
        }
        let rate = BURST / WINDOW.as_secs_f64();
        let entry = map.entry(token_id.to_string()).or_insert((BURST, now));
        let refill = now.duration_since(entry.1).as_secs_f64() * rate;
        entry.0 = (entry.0 + refill).min(BURST);
        entry.1 = now;
        if entry.0 < 1.0 {
            return false;
        }
        entry.0 -= 1.0;
        true
    }
}

/// The buckets of this process.
pub fn global() -> &'static Buckets {
    static B: std::sync::OnceLock<Buckets> = std::sync::OnceLock::new();
    B.get_or_init(Buckets::default)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_burst_then_refills() {
        let b = Buckets::default();
        let t0 = Instant::now();
        for _ in 0..300 {
            assert!(b.take_at("a", t0));
        }
        assert!(!b.take_at("a", t0));
        assert!(b.take_at("b", t0), "per token");
        assert!(b.take_at("a", t0 + Duration::from_secs(2)), "one request back per second");
        assert!(b.take_at("a", t0 + Duration::from_secs(2)), "two seconds, two requests");
        assert!(!b.take_at("a", t0 + Duration::from_secs(2)));
    }
}
