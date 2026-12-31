'use strict';
// What the fixtures of compact.js do not ask of 26.80 to 26.83.
module.exports = ({ refuse, accept, runs, stops, job, finding }) => {
    // spec: 26.80/neither-form-allocates-cannot-be-assigned-to
    const player = 'struct Home { city: String }\nstruct Player {\n    score: i64\n    home: Option<Home>\n}\n';
    accept(player + '@noalloc\nfunc f(p: view Option<Player>): i64 { return (p?.score ?: 0) + (p?.home?.city.byteLength ?: 0) as i64 }\nfunc main() { }\n');
    refuse('K2-SYN-003', player + 'func f(p: edit Option<Player>) { p?.score = 1 }\nfunc main() { }\n', ['p?.score = 1', 'p = none']);
    refuse('K2-OPTION-001', player + 'func f(p: view Player): i64 { return p.score ?: 0 }\nfunc main() { }\n', ['p.score ?: 0', 'p.score']);
    refuse('K2-OWN-001', player + 'func main() {\n    let h: Option<String> = some(String("a"))\n    let a = take h ?: String("b")\n    let b = take h ?: String("c")\n}\n', ['    let b = take h ?: String("c")\n', '']);

    // spec: 26.81/transaction-is-a-word-only-before-a, 26.81/what-is-refused-here-is-k2-tx
    const count = 'struct Count implements Copy { n: i64 }\n';
    runs('3 4 5', count + 'func transaction(n: i64): i64 { return n + 1 }\nstruct T { transaction: i64 }\nfunc main() {\n    var transaction1 = 2\n    transaction1 += 1\n    let t = T { transaction: 4 }\n    let c = transaction(4)\n    print("{transaction1} {t.transaction} {c}")\n}\n');
    runs('3', 'func main() {\n    var transaction = 2\n    transaction += 1\n    print(transaction)\n}\n');
    // What is printed is not taken back; the state is.
    runs('said 5\n1', count + 'func f(c: edit Count): Option<unit> {\n    transaction c {\n        c.n = 5\n        print("said {c.n}")\n        if c.n == 5 { return none }\n    }\n    return some(())\n}\nfunc main() {\n    var c = Count { n: 1 }\n    let r = f(edit c)\n    print(c.n)\n}\n');
    refuse('K2-TX-001', count + 'func f(c: edit Count): i64 {\n    transaction c { return 1 }\n    return 2\n}\nfunc main() { }\n', ['return 1', 'c.n = 1']);

    // spec: 26.83/actor-is-a-word-only-before-a
    runs('1 2 3', 'struct S {\n    actor: i64\n    on: i64\n}\nfunc actor(n: i64): i64 { return n }\nfunc main() {\n    let s = S { actor: 1, on: 2 }\n    let on = actor(3)\n    print("{s.actor} {s.on} {on}")\n}\n');
};
