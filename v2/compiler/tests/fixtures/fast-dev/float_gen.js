'use strict';
// Random programs of floating-point code for fast_dev.js: functions over f64, f32, i64 and bool that call each other,
// branch, loop and return structs, run on ordinary and extreme arguments. Every result goes into a digest by its bits
// (one value for every NaN), so two builds of a program agree only if every operation does.
module.exports = function generate(seed) {
    let state = BigInt(seed) * 6364136223846793005n + 1442695040888963407n;
    const next = n => {
        state = (state * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
        return Number((state >> 33n) % BigInt(n));
    };
    const pick = list => list[next(list.length)];
    const wide = ['0.0', '1.0', '0.5', '3.0', '0.1', '1.0e-9', '123456.789', '1.0e300', '2.5', '1.0e-310'];
    const single = ['0.0', '1.0', '0.5', '3.0', '0.1', '1.0e-9', '1234.5', '1.0e38', '1.0e-44'];
    const shapes = [['f64', 'f64', 'f64'], ['f32', 'i64', 'f64', 'bool'], ['f32', 'f32', 'f32', 'f32'], ['f64', 'f64', 'f64', 'f64', 'f64'], ['i64', 'f32'], ['f64', 'f32', 'f32', 'f64', 'i64', 'i64']];
    const functions = [];
    let locals, fields, depth;
    const named = type => locals.filter(v => v.type === type).map(v => v.name).concat(fields.filter(v => v.type === type).map(v => v.name));
    const compare = (a, b) => `((${a}) ${pick(['<', '<=', '>', '>=', '==', '!='])} (${b}))`;
    function call(type) {
        const known = functions.filter(g => g.type === type);
        if (!known.length) return null;
        const f = pick(known);
        return `${f.name}(${f.parameters.map(p => expression(p)).join(', ')})`;
    }
    function expression(type) {
        depth += 1;
        const leaf = depth > 4 || next(5) === 0;
        let text;
        if (leaf) {
            const names = named(type);
            if (names.length && next(4)) text = pick(names);
            else if (type === 'f64') text = `(${pick(wide)} as f64)`;
            else if (type === 'f32') text = `(${pick(single)} as f32)`;
            else if (type === 'i64') text = `(${next(2000) - 1000} as i64)`;
            else text = pick(['true', 'false']);
        } else if (type === 'bool') {
            const kind = next(5);
            if (kind === 0) text = `(${expression('bool')} ${pick(['&&', '||'])} ${expression('bool')})`;
            else if (kind === 1) text = `(!${expression('bool')})`;
            else { const t = pick(['f64', 'f32', 'i64']); text = compare(expression(t), expression(t)); }
        } else if (type === 'i64') {
            const kind = next(4);
            // Masked, so that integer overflow, which traps, is not what most programs end with.
            if (kind === 0) text = `(((${expression('f64')}) as i64) & 4095)`;
            else if (kind === 1) text = `(((${expression('f32')}) as ${pick(['i8', 'i16', 'i32', 'u8', 'u16', 'u32'])}) as i64)`;
            else if (kind === 2) text = `(((${expression('f64')}) as u64 & 65535) as i64)`;
            else text = `((${expression('i64')} & 65535) ${pick(['+', '-', '*'])} (${expression('i64')} & 255))`;
        } else {
            const kind = next(8);
            const other = type === 'f64' ? 'f32' : 'f64';
            if (kind === 0) text = `(-${expression(type)})`;
            else if (kind === 1) text = `((${expression(other)}) as ${type})`;
            else if (kind === 2) text = `((${expression('i64')}) as ${type})`;
            else if (kind === 3) text = `(if ${expression('bool')} { ${expression(type)} } else { ${expression(type)} })`;
            else if (kind === 4) text = call(type) || `(${expression(type)} * ${expression(type)})`;
            else text = `(${expression(type)} ${pick(['+', '-', '*', '/', '+', '-', '*', '%'])} ${expression(type)})`;
        }
        depth -= 1;
        return text;
    }
    function body(lines, indent, level) {
        const count = 1 + next(4);
        for (let i = 0; i < count; i++) {
            const variables = locals.filter(v => v.variable);
            const kind = next(6);
            if (kind === 0 && level < 2) {
                lines.push(`${indent}if ${expression('bool')} {`);
                const kept = locals.length;
                body(lines, indent + '    ', level + 1);
                locals.length = kept;
                lines.push(`${indent}} else {`);
                body(lines, indent + '    ', level + 1);
                locals.length = kept;
                lines.push(`${indent}}`);
            } else if (kind === 1 && level < 2) {
                lines.push(`${indent}for k${level} in 0..${1 + next(4)} {`);
                const kept = locals.length;
                body(lines, indent + '    ', level + 1);
                locals.length = kept;
                lines.push(`${indent}}`);
            } else if (kind === 2 && variables.length) {
                const v = pick(variables);
                lines.push(`${indent}${v.name} = ${expression(v.type)}`);
            } else if (kind === 3) {
                const shape = next(shapes.length), name = `s${lines.length}`;
                lines.push(`${indent}let ${name} = shape${shape}(${expression('f64')}, ${expression('f32')}, ${expression('i64')})`);
                shapes[shape].forEach((type, at) => locals.push({ name: `${name}.f${at}`, type }));
            } else {
                const type = pick(['f64', 'f64', 'f32', 'f32', 'i64', 'bool']), name = `v${lines.length}`, variable = next(2) === 0;
                lines.push(`${indent}${variable ? 'var' : 'let'} ${name}: ${type} = ${expression(type)}`);
                locals.push({ name, type, variable });
            }
        }
    }
    const out = [];
    shapes.forEach((shape, i) => {
        out.push(`struct Shape${i} implements Copy {`, ...shape.map((type, at) => `    f${at}: ${type}`), '}');
        out.push(`func shape${i}(a: f64, b: f32, c: i64): Shape${i} {`);
        locals = [{ name: 'a', type: 'f64' }, { name: 'b', type: 'f32' }, { name: 'c', type: 'i64' }];
        fields = [];
        depth = 2;
        out.push(`    return Shape${i} { ${shape.map((type, at) => `f${at}: ${expression(type)}`).join(', ')} }`, '}');
    });
    for (let i = 0; i < 6; i++) {
        const parameters = Array.from({ length: 1 + next(7) }, () => pick(['f64', 'f32', 'i64', 'bool', 'f64', 'f32']));
        const type = pick(['f64', 'f32']);
        locals = parameters.map((t, at) => ({ name: `p${at}`, type: t }));
        fields = [];
        depth = 0;
        const lines = [`func f${i}(${parameters.map((t, at) => `p${at}: ${t}`).join(', ')}): ${type} {`];
        body(lines, '    ', 0);
        lines.push(`    return ${expression(type)}`, '}');
        out.push(...lines);
        functions.push({ name: `f${i}`, parameters, type });
    }
    out.push('@wraps\nfunc mix(d: edit u64, bits: u64) { d = ((d ^ (bits & 4294967295)) * 1099511 ^ (bits >> 32)) & 1152921504606846975 }',
        'func wide(d: edit u64, x: f64) { if x != x { mix(edit d, 1) } else { mix(edit d, x.bits()) } }',
        'func narrow(d: edit u64, x: f32) { if x != x { mix(edit d, 1) } else { mix(edit d, x.bits() as u64) } }',
        'func main(): i32 {', '    var d: u64 = 7',
        '    let values: List<f64> = list[0.0, -0.0, 1.0, -1.5, 0.3, 1.0e200, -1.0e200, 9.3e18, -7.25, 4294967296.5, 1.0e-320, 1.0 / 0.0, -1.0 / 0.0, 0.0 / 0.0, 33554433.0]',
        '    for i in 0..values.length {', '        for k in 0..values.length {', '            let a = values[i]', '            let b = values[k]');
    for (const f of functions) {
        const given = f.parameters.map((t, at) => {
            const source = at % 2 ? 'b' : 'a';
            if (t === 'f64') return source;
            if (t === 'f32') return `${source} as f32`;
            if (t === 'i64') return `(((i * ${at + 3} + k) % 97) as i64) - 40`;
            return `(i + k + ${at}) % 2 == 0`;
        });
        out.push(`            ${f.type === 'f64' ? 'wide' : 'narrow'}(edit d, ${f.name}(${given.join(', ')}))`);
    }
    out.push('        }', '        print(d)', '    }', '    return 0', '}');
    return out.join('\n') + '\n';
};
