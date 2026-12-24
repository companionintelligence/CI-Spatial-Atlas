//! The numeric work behind the Atlas sky, compiled to WebAssembly SIMD.
//!
//! Everything here runs once per page, in a worker: a tiling 3D cloud volume
//! with its mip chain, and the two atmosphere tables of Hillaire 2020 ("A
//! Scalable and Production Ready Sky and Atmosphere Rendering Technique").
//! Nothing is called per frame. The shaders read the results as textures.
//!
//! No dependencies and no imports: JavaScript instantiates the module with an
//! empty import object, calls a `bake_*` function and copies the bytes at the
//! returned pointer. Buffers are never freed because the worker exits.

use std::f32::consts::PI;

#[cfg(target_arch = "wasm32")]
use core::arch::wasm32::*;

fn leak(data: Vec<u8>) -> *const u8 {
    Box::leak(data.into_boxed_slice()).as_ptr()
}

// ---------------------------------------------------------------- noise

fn hash(x: u32, y: u32, z: u32, seed: u32) -> u32 {
    let mut h = seed ^ x.wrapping_mul(0x9E37_79B1) ^ y.wrapping_mul(0x85EB_CA77) ^ z.wrapping_mul(0xC2B2_AE3D);
    h = (h ^ (h >> 15)).wrapping_mul(0x2C1B_3C6D);
    h = (h ^ (h >> 12)).wrapping_mul(0x297A_2D39);
    h ^ (h >> 15)
}

fn unit(h: u32) -> f32 {
    (h >> 8) as f32 / 16_777_216.0
}

fn fade(t: f32) -> f32 {
    t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
}

/// One octave of gradient noise that repeats every `period` cells.
struct Perlin {
    period: usize,
    gradients: Vec<[f32; 3]>,
}

impl Perlin {
    fn new(period: usize, seed: u32) -> Self {
        let mut gradients = Vec::with_capacity(period * period * period);
        for z in 0..period {
            for y in 0..period {
                for x in 0..period {
                    let h = hash(x as u32, y as u32, z as u32, seed);
                    let cos = unit(h) * 2.0 - 1.0;
                    let angle = unit(h.wrapping_mul(0x9E37_79B1)) * 2.0 * PI;
                    let sin = (1.0 - cos * cos).sqrt();
                    gradients.push([sin * angle.cos(), sin * angle.sin(), cos]);
                }
            }
        }
        Self { period, gradients }
    }

    fn at(&self, x: f32, y: f32, z: f32) -> f32 {
        let n = self.period;
        let (i, j, k) = (x as usize, y as usize, z as usize);
        let (fx, fy, fz) = (x - i as f32, y - j as f32, z - k as f32);
        let corner = |a: usize, b: usize, c: usize| {
            let g = self.gradients[((k + c) % n * n + (j + b) % n) * n + (i + a) % n];
            g[0] * (fx - a as f32) + g[1] * (fy - b as f32) + g[2] * (fz - c as f32)
        };
        let (u, v, w) = (fade(fx), fade(fy), fade(fz));
        let mix = |a: f32, b: f32, t: f32| a + (b - a) * t;
        mix(
            mix(mix(corner(0, 0, 0), corner(1, 0, 0), u), mix(corner(0, 1, 0), corner(1, 1, 0), u), v),
            mix(mix(corner(0, 0, 1), corner(1, 0, 1), u), mix(corner(0, 1, 1), corner(1, 1, 1), u), v),
            w,
        )
    }
}

/// One octave of inverted cellular noise. A row of voxels shares its 3x3
/// neighbourhood in y and z, so the points of that neighbourhood are gathered
/// once per cell and tested four at a time.
struct Worley {
    period: usize,
    points: Vec<[f32; 3]>,
}

const NEAR: usize = 28; // 27 neighbours, padded to a multiple of four

impl Worley {
    fn new(period: usize, seed: u32) -> Self {
        let mut points = Vec::with_capacity(period * period * period);
        for z in 0..period {
            for y in 0..period {
                for x in 0..period {
                    let a = hash(x as u32, y as u32, z as u32, seed);
                    let b = a.wrapping_mul(0x85EB_CA77) ^ (a >> 13);
                    let c = b.wrapping_mul(0xC2B2_AE3D) ^ (b >> 11);
                    points.push([unit(a), unit(b), unit(c)]);
                }
            }
        }
        Self { period, points }
    }

    fn row(&self, y: f32, z: f32, size: usize, out: &mut [f32]) {
        let n = self.period;
        let (j, k) = (y as usize, z as usize);
        let step = n as f32 / size as f32;
        let (mut px, mut dyz) = ([0f32; NEAR], [9f32; NEAR]);
        let mut cell = usize::MAX;
        for (i, value) in out.iter_mut().enumerate().take(size) {
            let x = (i as f32 + 0.5) * step;
            if x as usize != cell {
                cell = x as usize;
                let mut slot = 0;
                for c in 0..3 {
                    for b in 0..3 {
                        for a in 0..3 {
                            let p = self.points
                                [((k + c + n - 1) % n * n + (j + b + n - 1) % n) * n + (cell + a + n - 1) % n];
                            px[slot] = (cell + a) as f32 - 1.0 + p[0];
                            let dy = (j + b) as f32 - 1.0 + p[1] - y;
                            let dz = (k + c) as f32 - 1.0 + p[2] - z;
                            dyz[slot] = dy * dy + dz * dz;
                            slot += 1;
                        }
                    }
                }
            }
            *value = (1.0 - nearest(&px, &dyz, x).sqrt()).max(0.0);
        }
    }
}

#[cfg(target_arch = "wasm32")]
fn nearest(px: &[f32; NEAR], dyz: &[f32; NEAR], x: f32) -> f32 {
    let at = f32x4_splat(x);
    let mut best = f32x4_splat(9.0);
    for i in (0..NEAR).step_by(4) {
        // SAFETY: i + 3 < NEAR, and v128_load has no alignment requirement.
        let (p, d) = unsafe { (v128_load(px.as_ptr().add(i).cast()), v128_load(dyz.as_ptr().add(i).cast())) };
        let dx = f32x4_sub(p, at);
        best = f32x4_pmin(best, f32x4_add(f32x4_mul(dx, dx), d));
    }
    f32x4_extract_lane::<0>(best)
        .min(f32x4_extract_lane::<1>(best))
        .min(f32x4_extract_lane::<2>(best))
        .min(f32x4_extract_lane::<3>(best))
}

#[cfg(not(target_arch = "wasm32"))]
fn nearest(px: &[f32; NEAR], dyz: &[f32; NEAR], x: f32) -> f32 {
    px.iter().zip(dyz).map(|(p, d)| (p - x) * (p - x) + d).fold(9.0, f32::min)
}

fn remap(v: f32, a: f32, b: f32) -> f32 {
    ((v - a) / (b - a)).clamp(0.0, 1.0)
}

/// Bytes in a `size`³ RG8 volume with every mip down to 1³.
#[no_mangle]
pub extern "C" fn cloud_volume_bytes(size: u32) -> u32 {
    let (mut n, mut total) = (size, 0);
    loop {
        total += n * n * n * 2;
        if n == 1 {
            return total;
        }
        n /= 2;
    }
}

/// Tiling cloud density, `size` a power of two. R is Perlin noise eroded by
/// Worley cells (billows), G is a finer Worley fBm (wisps). Both are stretched
/// to the full byte range so a coverage threshold means the same everywhere.
#[no_mangle]
pub extern "C" fn bake_cloud_volume(size: u32, seed: u32) -> *const u8 {
    let n = size as usize;
    let count = n * n * n;
    let perlin: Vec<Perlin> = [4, 8, 16].iter().map(|&p| Perlin::new(p, seed ^ p as u32)).collect();
    let cells: Vec<Worley> = [4, 8, 16, 32].iter().map(|&p| Worley::new(p, seed ^ (p as u32) << 8)).collect();
    let mut shape = vec![0f32; count];
    let mut detail = vec![0f32; count];
    let mut rows = vec![vec![0f32; n]; cells.len()];
    for z in 0..n {
        for y in 0..n {
            let (v, w) = ((y as f32 + 0.5) / n as f32, (z as f32 + 0.5) / n as f32);
            for (octave, row) in cells.iter().zip(rows.iter_mut()) {
                let p = octave.period as f32;
                octave.row(v * p, w * p, n, row);
            }
            let start = (z * n + y) * n;
            for x in 0..n {
                let u = (x as f32 + 0.5) / n as f32;
                let mut soft = 0.0;
                let mut gain = 0.62;
                for octave in &perlin {
                    let p = octave.period as f32;
                    soft += gain * octave.at(u * p, v * p, w * p);
                    gain *= 0.5;
                }
                let billow = rows[0][x] * 0.6 + rows[1][x] * 0.28 + rows[2][x] * 0.12;
                shape[start + x] = remap(soft * 0.95 + 0.5, (1.0 - billow) * 0.62, 1.0);
                detail[start + x] = rows[1][x] * 0.5 + rows[2][x] * 0.32 + rows[3][x] * 0.18;
            }
        }
    }
    let mut out = Vec::with_capacity(cloud_volume_bytes(size) as usize);
    stretch(&mut shape);
    stretch(&mut detail);
    for (a, b) in shape.iter().zip(&detail) {
        out.push((a * 255.0 + 0.5) as u8);
        out.push((b * 255.0 + 0.5) as u8);
    }
    let (mut from, mut m) = (0, n);
    while m > 1 {
        let half = m / 2;
        for z in 0..half {
            for y in 0..half {
                for x in 0..half {
                    for c in 0..2 {
                        let mut sum = 4u32;
                        for i in 0..8 {
                            let (a, b, d) = (x * 2 + (i & 1), y * 2 + (i >> 1 & 1), z * 2 + (i >> 2));
                            sum += out[from + ((d * m + b) * m + a) * 2 + c] as u32;
                        }
                        out.push((sum >> 3) as u8);
                    }
                }
            }
        }
        from += m * m * m * 2;
        m = half;
    }
    leak(out)
}

fn stretch(data: &mut [f32]) {
    let lo = data.iter().copied().fold(f32::MAX, f32::min);
    let hi = data.iter().copied().fold(f32::MIN, f32::max);
    let k = 1.0 / (hi - lo).max(1e-6);
    data.iter_mut().for_each(|v| *v = (*v - lo) * k);
}

// ----------------------------------------------------------- atmosphere

/// Kilometres. The shaders squash the ellipsoid onto this sphere.
const GROUND: f32 = 6378.137;
const TOP: f32 = GROUND + 100.0;
const RAYLEIGH: [f32; 3] = [5.802e-3, 13.558e-3, 33.1e-3];
const OZONE: [f32; 3] = [0.650e-3, 1.881e-3, 0.085e-3];
const MIE_SCATTER: f32 = 3.996e-3;
const MIE_EXTINCT: f32 = 4.44e-3;
const ALBEDO: f32 = 0.3;

fn densities(h: f32) -> (f32, f32, f32) {
    ((-h / 8.0).exp(), (-h / 1.2).exp(), (1.0 - (h - 25.0).abs() / 15.0).max(0.0))
}

fn extinction(h: f32) -> [f32; 3] {
    let (r, m, o) = densities(h);
    [0, 1, 2].map(|i| RAYLEIGH[i] * r + MIE_EXTINCT * m + OZONE[i] * o)
}

/// Distance along a ray from radius `r` with zenith cosine `mu` to a sphere.
fn exit(r: f32, mu: f32, sphere: f32) -> f32 {
    let d = r * r * (mu * mu - 1.0) + sphere * sphere;
    if d < 0.0 { 0.0 } else { (-r * mu + d.sqrt()).max(0.0) }
}

fn hits_ground(r: f32, mu: f32) -> bool {
    mu < 0.0 && r * r * (mu * mu - 1.0) + GROUND * GROUND >= 0.0
}

fn transmittance(r: f32, mu: f32) -> [f32; 3] {
    const STEPS: usize = 40;
    let length = exit(r, mu, TOP);
    let dt = length / STEPS as f32;
    let mut depth = [0f32; 3];
    for i in 0..STEPS {
        let t = (i as f32 + 0.5) * dt;
        let e = extinction((r * r + t * t + 2.0 * r * mu * t).sqrt() - GROUND);
        (0..3).for_each(|c| depth[c] += e[c] * dt);
    }
    depth.map(|d| (-d).exp())
}

/// Transmittance tabulated once at the size the shaders use. Integrating it
/// afresh for each of the 1.3 million samples below took a full second.
struct Table {
    width: usize,
    height: usize,
    texels: Vec<[f32; 3]>,
}

impl Table {
    /// u is the zenith cosine measured from the local horizon, v is the
    /// square root of height over the 100 km shell.
    fn new(width: usize, height: usize) -> Self {
        let mut texels = Vec::with_capacity(width * height);
        for y in 0..height {
            let v = y as f32 / (height - 1) as f32;
            let r = GROUND + (v * v * 100.0).max(0.001);
            let horizon = horizon(r);
            for x in 0..width {
                let u = x as f32 / (width - 1) as f32;
                texels.push(transmittance(r, horizon + (1.0 - horizon) * u * u));
            }
        }
        Self { width, height, texels }
    }

    fn at(&self, r: f32, mu: f32) -> [f32; 3] {
        let horizon = horizon(r);
        let u = ((mu - horizon) / (1.0 - horizon)).clamp(0.0, 1.0).sqrt() * (self.width - 1) as f32;
        let v = ((r - GROUND) / 100.0).clamp(0.0, 1.0).sqrt() * (self.height - 1) as f32;
        let (i, j) = (u as usize, v as usize);
        let (fu, fv) = (u - i as f32, v - j as f32);
        let (i1, j1) = ((i + 1).min(self.width - 1), (j + 1).min(self.height - 1));
        let row = |y: usize, x: usize, c: usize| self.texels[y * self.width + x][c];
        [0, 1, 2].map(|c| {
            (row(j, i, c) * (1.0 - fu) + row(j, i1, c) * fu) * (1.0 - fv)
                + (row(j1, i, c) * (1.0 - fu) + row(j1, i1, c) * fu) * fv
        })
    }
}

fn horizon(r: f32) -> f32 {
    -(1.0 - (GROUND / r) * (GROUND / r)).max(0.0).sqrt()
}

fn bytes(texel: [f32; 3], out: &mut Vec<u8>) {
    // Square root encoding spends the eight bits where twilight needs them.
    texel.iter().for_each(|v| out.push((v.clamp(0.0, 1.0).sqrt() * 255.0 + 0.5) as u8));
    out.push(255);
}

/// Transmittance to space, RGBA8, laid out as `Table` describes.
#[no_mangle]
pub extern "C" fn bake_transmittance(width: u32, height: u32) -> *const u8 {
    let mut out = Vec::with_capacity((width * height * 4) as usize);
    Table::new(width as usize, height as usize).texels.into_iter().for_each(|t| bytes(t, &mut out));
    leak(out)
}

/// Light scattered twice or more, per unit of sunlight, RGBA8 and scaled by
/// eight. u is the solar zenith cosine, v is height as above.
#[no_mangle]
pub extern "C" fn bake_multiscatter(size: u32) -> *const u8 {
    const SPREAD: usize = 8;
    const STEPS: usize = 20;
    let table = Table::new(256, 64);
    let mut out = Vec::with_capacity((size * size * 4) as usize);
    for y in 0..size {
        let v = y as f32 / (size - 1) as f32;
        let r = GROUND + (v * v * 100.0).max(0.01);
        for x in 0..size {
            let sun_mu = x as f32 / (size - 1) as f32 * 2.0 - 1.0;
            let sun = [(1.0 - sun_mu * sun_mu).max(0.0).sqrt(), 0.0, sun_mu];
            let (mut second, mut again) = ([0f32; 3], [0f32; 3]);
            for i in 0..SPREAD * SPREAD {
                let cos = 1.0 - 2.0 * ((i / SPREAD) as f32 + 0.5) / SPREAD as f32;
                let angle = 2.0 * PI * ((i % SPREAD) as f32 + 0.5) / SPREAD as f32;
                let sin = (1.0 - cos * cos).sqrt();
                let dir = [sin * angle.cos(), sin * angle.sin(), cos];
                let ground = hits_ground(r, cos);
                let length = if ground {
                    -r * cos - (r * r * (cos * cos - 1.0) + GROUND * GROUND).sqrt()
                } else {
                    exit(r, cos, TOP)
                };
                let dt = length / STEPS as f32;
                let mut through = [1f32; 3];
                let sunlight = |p: [f32; 3]| {
                    let radius = (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt();
                    let mu = (p[0] * sun[0] + p[2] * sun[2]) / radius;
                    if hits_ground(radius, mu) { [0.0; 3] } else { table.at(radius, mu) }
                };
                for s in 0..STEPS {
                    let t = (s as f32 + 0.5) * dt;
                    let p = [dir[0] * t, dir[1] * t, r + dir[2] * t];
                    let h = (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt() - GROUND;
                    let (dr, dm, _) = densities(h);
                    let (e, light) = (extinction(h), sunlight(p));
                    for c in 0..3 {
                        let scatter = RAYLEIGH[c] * dr + MIE_SCATTER * dm;
                        let pass = (-e[c] * dt).exp();
                        let kept = through[c] * scatter * (1.0 - pass) / e[c].max(1e-9);
                        second[c] += kept * light[c] / (4.0 * PI);
                        again[c] += kept;
                        through[c] *= pass;
                    }
                }
                if ground {
                    let p = [dir[0] * length, dir[1] * length, r + dir[2] * length];
                    let radius = (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt();
                    let mu = ((p[0] * sun[0] + p[2] * sun[2]) / radius).max(0.0);
                    let light = sunlight(p.map(|q| q * (GROUND + 0.01) / radius));
                    (0..3).for_each(|c| second[c] += through[c] * light[c] * mu * ALBEDO / PI);
                }
            }
            let rays = (SPREAD * SPREAD) as f32;
            bytes([0, 1, 2].map(|c| 8.0 * second[c] / rays / (1.0 - (again[c] / rays).min(0.95))), &mut out);
        }
    }
    leak(out)
}
