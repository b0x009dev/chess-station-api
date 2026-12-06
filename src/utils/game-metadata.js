export function playerName(value) {
  return value.replace(/^\s*,\s*(?=\p{L})/u, '');
}

export function eventName(value) {
  return value.replace(/^(Round [0-9.]+:)\s*,\s*(?=\p{L})/iu, '$1 ');
}
