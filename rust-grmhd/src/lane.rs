//! Eight numbers at a time: plain arrays the compiler turns into vector instructions.
use std::ops::*;
pub const L: usize = 8;
#[derive(Clone, Copy, Debug)]
#[repr(align(64))]
pub struct V(pub [f64; L]);
pub type Mask = [bool; L];
#[inline(always)] pub fn v(x: f64) -> V { V([x; L]) }
macro_rules! op { ($t:ident, $f:ident, $o:tt) => {
    impl $t for V { type Output = V; #[inline(always)] fn $f(self, b: V) -> V { let mut r = [0.0; L]; for i in 0..L { r[i] = self.0[i] $o b.0[i]; } V(r) } }
    impl $t<f64> for V { type Output = V; #[inline(always)] fn $f(self, b: f64) -> V { let mut r = [0.0; L]; for i in 0..L { r[i] = self.0[i] $o b; } V(r) } }
    impl $t<V> for f64 { type Output = V; #[inline(always)] fn $f(self, b: V) -> V { let mut r = [0.0; L]; for i in 0..L { r[i] = self $o b.0[i]; } V(r) } }
} }
op!(Add, add, +); op!(Sub, sub, -); op!(Mul, mul, *); op!(Div, div, /);
impl Neg for V { type Output = V; #[inline(always)] fn neg(self) -> V { let mut r = [0.0; L]; for i in 0..L { r[i] = -self.0[i]; } V(r) } }
impl V {
    #[inline(always)] pub fn map(self, f: impl Fn(f64) -> f64) -> V { let mut r = [0.0; L]; for i in 0..L { r[i] = f(self.0[i]); } V(r) }
    #[inline(always)] pub fn sqrt(self) -> V { self.map(f64::sqrt) }
    #[inline(always)] pub fn abs(self) -> V { self.map(f64::abs) }
    #[inline(always)] pub fn max(self, b: V) -> V { let mut r = [0.0; L]; for i in 0..L { r[i] = if self.0[i] > b.0[i] { self.0[i] } else { b.0[i] }; } V(r) }
    #[inline(always)] pub fn min(self, b: V) -> V { let mut r = [0.0; L]; for i in 0..L { r[i] = if self.0[i] < b.0[i] { self.0[i] } else { b.0[i] }; } V(r) }
    #[inline(always)] pub fn lt(self, b: V) -> Mask { let mut r = [false; L]; for i in 0..L { r[i] = self.0[i] < b.0[i]; } r }
    #[inline(always)] pub unsafe fn load(p: *const f64) -> V { V(*(p as *const [f64; L])) }
    #[inline(always)] pub unsafe fn store(self, p: *mut f64) { *(p as *mut [f64; L]) = self.0; }
}
/// where c, a, else b
#[inline(always)] pub fn sel(c: &Mask, a: V, b: V) -> V { let mut r = [0.0; L]; for i in 0..L { r[i] = if c[i] { a.0[i] } else { b.0[i] }; } V(r) }
#[inline(always)] pub fn any(c: &Mask) -> bool { let mut o = false; for i in 0..L { o |= c[i]; } o }
