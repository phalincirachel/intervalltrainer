// Split the pinned Online AMT graph at the flattened CNN output. Keep the
// original download/cache and copy protobuf fields verbatim (no conversion).
const decoder = new TextDecoder();
function* fields(bytes) {
  let i = 0;
  function integer() {
    let n = 0, scale = 1;
    do {
      if (i >= bytes.length) throw Error('Incomplete model');
      n += (bytes[i] & 127)*scale;
      scale *= 128;
    } while (bytes[i++] & 128);
    return n;
  }
  while (i < bytes.length) {
    const start = i, tag = integer(), key = tag >>> 3;
    let value;
    switch (tag & 7) {
      case 0: integer(); break;
      case 1: i += 8; break;
      case 2: {
        const length = integer();
        value = bytes.subarray(i,i+length);
        i += length;
        break;
      }
      case 5: i += 4; break;
      default: throw Error('Unexpected wire type');
    }
    yield {key,value,raw:bytes.subarray(start,i)};
  }
}
function name(bytes,key = 1) {
  for (const f of fields(bytes)) if (f.key === key) return decoder.decode(f.value);
}
function wrap(key,parts) {
  let size = parts.reduce((s,p)=>s+p.length,0);
  const tag = [key*8+2];
  while (size >= 128) { tag.push(128+(size&127)); size >>>= 7; }
  tag.push(size);
  return [Uint8Array.from(tag),...parts];
}
export function split(model) {
  const root = [...fields(model)];
  const graph = [...fields(root.find(f=>f.key===7).value)];
  const nodes = graph.filter(f=>f.key===1);
  if (nodes.length !== 110 || name(nodes[51].value,2) !== 'view_9') throw Error('Unknown AMT graph');
  const bridge = ['signal_active','view_9'];
  function part(front) {
    const used = new Set(), produced = new Set(), body = [];
    // Shared reset reshapes 2,4 and signal masks 101,103 are stateless.
    const shared = [2,4,101,103];
    const keep = new Set(nodes.filter((_,i)=>{
      if (i>=20 && i<=28) return false; // FFT provides sqrt directly.
      const acoustic = i <= 51 && (i < 7 || i > 9) || i===102 || i===104 || i===105;
      return shared.includes(i) || acoustic === front;
    }));
    for (const n of keep) for (const {key,value} of fields(n.value)) {
      if (key===1) used.add(decoder.decode(value));
      if (key===2) produced.add(decoder.decode(value));
    }
    for (const f of graph) {
      if (f.key===1 && !keep.has(f)) continue;
      if (f.key===5 && !used.has(name(f.value,8))) continue;
      if (f.key>=11 && f.key<=13) {
        const id = name(f.value);
        if (front && id==='sqrt') {
          body.push(...wrap(11,[f.value]));
          continue;
        }
        if (bridge.includes(id)) {
          body.push(...wrap(front?12:11,[f.value]));
          continue;
        }
        if (!(f.key===11 ? used : produced).has(id)) continue;
      }
      body.push(f.raw);
    }
    const parts = root.flatMap(f=>f.key===7 ? wrap(7,body) : [f.raw]);
    const bytes = new Uint8Array(parts.reduce((s,p)=>s+p.length,0));
    let offset = 0;
    for (const p of parts) { bytes.set(p,offset); offset += p.length; }
    return bytes;
  }
  return [part(true),part(false)];
}
