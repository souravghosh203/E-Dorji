export function postgresPlaceholders(sql) {
  let index = 0;
  let quote = '';
  let result = '';
  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    if (quote) {
      result += char;
      if (char === quote && sql[i + 1] === quote) result += sql[++i];
      else if (char === quote) quote = '';
      continue;
    }
    if (char === "'" || char === '"') { quote = char; result += char; continue; }
    if (char === '?') result += `$${++index}`;
    else result += char;
  }
  return result;
}
