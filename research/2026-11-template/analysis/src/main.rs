//! The template piece's method: synthetic tool-call timings, their medians with bootstrap intervals, and the
//! figure. It writes `data/tool-calls.csv`, `figure-tool-calls.svg` and `figure-tool-calls.dark.svg` (the same
//! figure for dark paper; the site shows the one that matches the page) in the piece's folder. The numbers come
//! from a fixed seed, so every run gives the same ones; they describe no real system.

use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};

/// Three kinds of tool call, each a log-normal duration in milliseconds: name, median, spread.
const KINDS: [(&str, f64, f64); 3] = [
    ("Read a file", 38.0, 0.35),
    ("Run a command", 410.0, 0.6),
    ("Fetch a page", 950.0, 0.5),
];
const PER_KIND: usize = 60;
const RESAMPLES: usize = 2000;
const SEED: u64 = 20_261_128;

/// `SplitMix64`: a small, well-mixed generator, so the piece needs no crates.
struct Rng(u64);

impl Rng {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// Uniform in [0, 1).
    fn uniform(&mut self) -> f64 {
        #[expect(
            clippy::cast_precision_loss,
            reason = "53 random bits, exactly representable"
        )]
        let x = (self.next_u64() >> 11) as f64;
        x / 9_007_199_254_740_992.0 // 2^53
    }

    /// Standard normal, by the Box–Muller transform.
    fn normal(&mut self) -> f64 {
        let (u, v) = (1.0 - self.uniform(), self.uniform());
        (-2.0 * u.ln()).sqrt() * (std::f64::consts::TAU * v).cos()
    }

    fn below(&mut self, n: usize) -> usize {
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            clippy::cast_precision_loss,
            reason = "n is small"
        )]
        let i = (self.uniform() * n as f64) as usize;
        i
    }
}

fn median(xs: &[f64]) -> f64 {
    let mut s = xs.to_vec();
    s.sort_by(f64::total_cmp);
    let n = s.len();
    if n % 2 == 1 {
        s[n / 2]
    } else {
        f64::midpoint(s[n / 2 - 1], s[n / 2])
    }
}

struct Stat {
    median: f64,
    lo: f64,
    hi: f64,
}

struct Palette {
    paper: &'static str,
    ink: &'static str,
    muted: &'static str,
    grid: &'static str,
    dot: &'static str,
    mark: &'static str,
}

fn main() -> std::io::Result<()> {
    let piece: PathBuf = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("analysis/ sits in the piece's folder")
        .to_path_buf();
    let mut rng = Rng(SEED);

    let samples: Vec<Vec<f64>> = KINDS
        .iter()
        .map(|&(_, m, sigma)| {
            (0..PER_KIND)
                .map(|_| m * (sigma * rng.normal()).exp())
                .collect()
        })
        .collect();

    let mut csv = String::from("kind,call,duration_ms\n");
    for (k, xs) in samples.iter().enumerate() {
        for (i, ms) in xs.iter().enumerate() {
            let _ = writeln!(csv, "{},{},{ms:.1}", KINDS[k].0, i + 1);
        }
    }
    fs::create_dir_all(piece.join("data"))?;
    fs::write(piece.join("data/tool-calls.csv"), csv)?;

    let stats: Vec<Stat> = samples
        .iter()
        .map(|xs| {
            let mut boots: Vec<f64> = (0..RESAMPLES)
                .map(|_| {
                    median(
                        &(0..xs.len())
                            .map(|_| xs[rng.below(xs.len())])
                            .collect::<Vec<_>>(),
                    )
                })
                .collect();
            boots.sort_by(f64::total_cmp);
            Stat {
                median: median(xs),
                lo: boots[RESAMPLES * 25 / 1000],
                hi: boots[RESAMPLES * 975 / 1000 - 1],
            }
        })
        .collect();
    for (k, s) in stats.iter().enumerate() {
        println!(
            "{}: median {:.0} ms, 95% interval {:.0}-{:.0} ms",
            KINDS[k].0, s.median, s.lo, s.hi
        );
    }

    let light = Palette {
        paper: "#fffaf2",
        ink: "#1d1712",
        muted: "#65574c",
        grid: "#e6dccd",
        dot: "#c9875f",
        mark: "#a8380a",
    };
    let dark = Palette {
        paper: "#211b16",
        ink: "#f6eee5",
        muted: "#bdae9f",
        grid: "#3a3027",
        dot: "#c98a62",
        mark: "#ff9a5a",
    };
    fs::write(
        piece.join("figure-tool-calls.svg"),
        figure(&samples, &stats, &light),
    )?;
    fs::write(
        piece.join("figure-tool-calls.dark.svg"),
        figure(&samples, &stats, &dark),
    )?;
    Ok(())
}

/// One row per kind: every call as a faint dot on a log scale, the median as a mark with its interval.
fn figure(samples: &[Vec<f64>], stats: &[Stat], c: &Palette) -> String {
    const W: f64 = 720.0;
    const ROW: f64 = 64.0;
    const LEFT: f64 = 132.0;
    const RIGHT: f64 = 28.0;
    const TOP: f64 = 20.0;
    const AXIS: f64 = 46.0;
    #[expect(clippy::cast_precision_loss, reason = "three rows")]
    let rows = KINDS.len() as f64;
    let h = TOP + rows * ROW + AXIS;
    let (lo, hi) = (10f64.log10(), 5000f64.log10());
    let x = |ms: f64| LEFT + (ms.clamp(10.0, 5000.0).log10() - lo) / (hi - lo) * (W - LEFT - RIGHT);

    let mut s = String::new();
    let _ = writeln!(
        s,
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {h}" width="{W}" height="{h}" role="img" font-family="Helvetica, Arial, sans-serif">"#
    );
    s.push_str("<title>Median duration of three kinds of tool call, with 95% bootstrap intervals (synthetic data)</title>\n");
    let _ = writeln!(s, r#"<rect width="{W}" height="{h}" fill="{}"/>"#, c.paper);
    for t in [10.0, 30.0, 100.0, 300.0, 1000.0, 3000.0] {
        let tx = x(t);
        let label = if t >= 1000.0 {
            format!("{} s", t / 1000.0)
        } else {
            format!("{t} ms")
        };
        let _ = writeln!(
            s,
            r#"<line x1="{tx:.1}" x2="{tx:.1}" y1="{TOP}" y2="{}" stroke="{}" stroke-width="1"/>"#,
            TOP + rows * ROW,
            c.grid
        );
        let _ = writeln!(
            s,
            r#"<text x="{tx:.1}" y="{}" font-size="12" fill="{}" text-anchor="middle">{label}</text>"#,
            TOP + rows * ROW + 20.0,
            c.muted
        );
    }
    let _ = writeln!(
        s,
        r#"<text x="{}" y="{}" font-size="12" fill="{}" text-anchor="middle">Duration per call (log scale)</text>"#,
        f64::midpoint(LEFT, W - RIGHT),
        h - 6.0,
        c.muted
    );
    for (k, (xs, st)) in samples.iter().zip(stats).enumerate() {
        #[expect(clippy::cast_precision_loss, reason = "three rows")]
        let cy = TOP + k as f64 * ROW + ROW / 2.0;
        let _ = writeln!(
            s,
            r#"<text x="{}" y="{:.1}" font-size="13" fill="{}" text-anchor="end">{}</text>"#,
            LEFT - 14.0,
            cy + 4.0,
            c.ink,
            KINDS[k].0
        );
        let mut jitter = Rng(k as u64 + 1);
        for &ms in xs {
            let _ = writeln!(
                s,
                r#"<circle cx="{:.1}" cy="{:.1}" r="3" fill="{}" fill-opacity="0.45"/>"#,
                x(ms),
                cy + (jitter.uniform() - 0.5) * 22.0,
                c.dot
            );
        }
        let _ = writeln!(
            s,
            r#"<line x1="{:.1}" x2="{:.1}" y1="{cy:.1}" y2="{cy:.1}" stroke="{}" stroke-width="2" stroke-linecap="round"/>"#,
            x(st.lo),
            x(st.hi),
            c.mark
        );
        let _ = writeln!(
            s,
            r#"<circle cx="{:.1}" cy="{cy:.1}" r="5.5" fill="{}" stroke="{}" stroke-width="2"/>"#,
            x(st.median),
            c.mark,
            c.paper
        );
        let _ = writeln!(
            s,
            r#"<text x="{:.1}" y="{:.1}" font-size="12" fill="{}">{:.0} ms</text>"#,
            x(st.hi) + 8.0,
            cy - 8.0,
            c.ink,
            st.median
        );
    }
    s.push_str("</svg>\n");
    s
}
