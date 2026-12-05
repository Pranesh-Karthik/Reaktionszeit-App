function usernameKey(value) {
  return String(value || '').normalize('NFKC').trim().toLocaleLowerCase('de-DE');
}

function validAge(value) {
  if (value === '' || value === null || value === undefined) return null;
  const age = Number(value);
  return Number.isInteger(age) && age >= 1 && age <= 120 ? age : null;
}

function summarize(records) {
  const values = records.map((r) => Number(r.reactionTimeMs)).filter((v) => Number.isFinite(v) && v > 0);
  const count = values.length;
  const mean = count ? values.reduce((a, b) => a + b, 0) / count : null;
  // Sample standard deviation; a single observation cannot estimate spread.
  const standardDeviation = count > 1
    ? Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (count - 1))
    : null;
  return { count, mean, standardDeviation };
}

module.exports = { usernameKey, validAge, summarize };
