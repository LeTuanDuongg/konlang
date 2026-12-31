// The Rust side of ops.kon: the same generator and operations on std's HashMap and sort_unstable.
use std::collections::HashMap;

struct Random { state: u64 }
impl Random {
    fn next(&mut self) -> u64 {
        let mut x = self.state;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.state = x;
        x
    }
    fn below(&mut self, limit: u64) -> u64 {
        let zone = u64::MAX - (u64::MAX % limit);
        let mut value = self.next();
        while value >= zone { value = self.next(); }
        value % limit
    }
}

fn mix(checksum: u64, value: u64) -> u64 { (checksum * 31 + value + 7) % 1000000007 }

fn main() {
    let mut r = Random { state: 2024 };
    let mut map: HashMap<i64, i64> = HashMap::new();
    let mut checksum = 0u64;
    for i in 0..2000000u64 {
        let key = r.below(5000) as i64 - 2500;
        let value = (i % 1000) as i64;
        match r.below(3) {
            0 => { if let Some(old) = map.insert(key, value) { checksum = mix(checksum, old as u64); } else { checksum = mix(checksum, 1); } }
            1 => { if let Some(old) = map.remove(&key) { checksum = mix(checksum, old as u64); } else { checksum = mix(checksum, 2); } }
            _ => { if let Some(old) = map.get(&key) { checksum = mix(checksum, *old as u64); } else { checksum = mix(checksum, 3); } }
        }
        if i % 1000 == 0 { checksum = mix(checksum, map.len() as u64); }
    }
    let mut round = 0;
    while round < 200 {
        let size = 1 + r.below(3000);
        let mut values = Vec::new();
        for _ in 0..size { values.push(r.below(2000) as i64 - 1000); }
        values.sort_unstable();
        let mut at = 0;
        while at < values.len() { checksum = mix(checksum, (values[at] + 1000) as u64); at += 1; }
        round += 1;
    }
    println!("{}", checksum);
}
