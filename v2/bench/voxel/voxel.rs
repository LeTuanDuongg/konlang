// The same program as voxel.kon, written as plain Rust: bounds-checked Vec, no unsafe, no threads.
const CHUNK_SIDE: i64 = 16;
const CHUNK_HEIGHT: i64 = 128;
const WORLD_SIDE: i64 = 24;
const SEED: u64 = 2026;

fn mix(x: i64, y: i64, z: i64) -> u64 {
    let mut h = (x as u64).wrapping_mul(11400714819323198485);
    h ^= (y as u64).wrapping_mul(14029467366897019727);
    h ^= (z as u64).wrapping_mul(1609587929392839161);
    h ^= SEED;
    h ^= h >> 29;
    h = h.wrapping_mul(9650029242287828579);
    h ^= h >> 32;
    h
}

fn corner(x: i64, y: i64, z: i64) -> i64 {
    (mix(x, y, z) & 255) as i64
}

fn blend(a: i64, b: i64, share: i64) -> i64 {
    a + ((b - a) * share) / 256
}

fn noise2(x: i64, z: i64, cell: i64) -> i64 {
    let (cx, cz) = (x / cell, z / cell);
    let sx = ((x % cell) * 256) / cell;
    let sz = ((z % cell) * 256) / cell;
    let near = blend(corner(cx, 0, cz), corner(cx + 1, 0, cz), sx);
    let far = blend(corner(cx, 0, cz + 1), corner(cx + 1, 0, cz + 1), sx);
    blend(near, far, sz)
}

fn noise3(x: i64, y: i64, z: i64, cell: i64) -> i64 {
    let (cx, cy, cz) = (x / cell, y / cell, z / cell);
    let sx = ((x % cell) * 256) / cell;
    let sy = ((y % cell) * 256) / cell;
    let sz = ((z % cell) * 256) / cell;
    let low = blend(blend(corner(cx, cy, cz), corner(cx + 1, cy, cz), sx), blend(corner(cx, cy, cz + 1), corner(cx + 1, cy, cz + 1), sx), sz);
    let high = blend(blend(corner(cx, cy + 1, cz), corner(cx + 1, cy + 1, cz), sx), blend(corner(cx, cy + 1, cz + 1), corner(cx + 1, cy + 1, cz + 1), sx), sz);
    blend(low, high, sy)
}

fn ground_height(x: i64, z: i64) -> i64 {
    let sum = noise2(x, z, 64) * 8 + noise2(x, z, 32) * 4 + noise2(x, z, 16) * 2 + noise2(x, z, 8);
    30 + sum / 45
}

fn at(x: i64, y: i64, z: i64) -> usize {
    (x + z * CHUNK_SIDE + y * CHUNK_SIDE * CHUNK_SIDE) as usize
}

fn fill(blocks: &mut Vec<u8>, chunk_x: i64, chunk_z: i64) {
    for z in 0..CHUNK_SIDE {
        for x in 0..CHUNK_SIDE {
            let world_x = chunk_x * CHUNK_SIDE + x;
            let world_z = chunk_z * CHUNK_SIDE + z;
            let top = ground_height(world_x, world_z);
            for y in 0..CHUNK_HEIGHT {
                let mut block = 0u8;
                if y < top {
                    block = 1;
                    if y == top - 1 {
                        block = 3;
                    } else if y > top - 4 {
                        block = 2;
                    }
                    if noise3(world_x, y, world_z, 12) > 180 {
                        block = 0;
                    }
                }
                blocks[at(x, y, z)] = block;
            }
        }
    }
}

fn is_air(blocks: &[u8], x: i64, y: i64, z: i64) -> bool {
    if x < 0 || y < 0 || z < 0 {
        return true;
    }
    if x >= CHUNK_SIDE || y >= CHUNK_HEIGHT || z >= CHUNK_SIDE {
        return true;
    }
    blocks[at(x, y, z)] == 0
}

fn add_face(faces: &mut Vec<u32>, x: i64, y: i64, z: i64, side: i64, block: u8) {
    faces.push((x | (y << 4) | (z << 11) | (side << 15) | ((block as i64) << 18)) as u32);
}

fn mesh(blocks: &[u8], faces: &mut Vec<u32>) {
    for y in 0..CHUNK_HEIGHT {
        for z in 0..CHUNK_SIDE {
            for x in 0..CHUNK_SIDE {
                let block = blocks[at(x, y, z)];
                if block != 0 {
                    if is_air(blocks, x - 1, y, z) { add_face(faces, x, y, z, 0, block); }
                    if is_air(blocks, x + 1, y, z) { add_face(faces, x, y, z, 1, block); }
                    if is_air(blocks, x, y - 1, z) { add_face(faces, x, y, z, 2, block); }
                    if is_air(blocks, x, y + 1, z) { add_face(faces, x, y, z, 3, block); }
                    if is_air(blocks, x, y, z - 1) { add_face(faces, x, y, z, 4, block); }
                    if is_air(blocks, x, y, z + 1) { add_face(faces, x, y, z, 5, block); }
                }
            }
        }
    }
}

fn main() {
    let mut checksum: u64 = 14695981039346656037;
    let mut total: u64 = 0;
    for chunk_z in 0..WORLD_SIDE {
        for chunk_x in 0..WORLD_SIDE {
            let mut blocks: Vec<u8> = Vec::new();
            for _ in 0..CHUNK_SIDE * CHUNK_SIDE * CHUNK_HEIGHT {
                blocks.push(0);
            }
            let mut faces: Vec<u32> = Vec::new();
            fill(&mut blocks, chunk_x, chunk_z);
            mesh(&blocks, &mut faces);
            for face in &faces {
                checksum = (checksum ^ (*face as u64)).wrapping_mul(1099511628211);
            }
            total += faces.len() as u64;
        }
    }
    println!("{}", checksum);
    println!("{}", total);
}
