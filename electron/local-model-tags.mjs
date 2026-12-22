// Pure helpers shared by the settings panel and the Electron download gate.
export function canonicalTag(value) {
  if (typeof value !== 'string' || !value) return '';
  const tag = value.toLowerCase().replace(/^(?:registry\.ollama\.ai\/)?library\//, '');
  return tag.includes(':') ? tag : tag + ':latest';
}

export function requiresUpgrade(version, minimum) {
  if (!version) return false;
  const actual = version.split('.').map(part => Number.parseInt(part, 10));
  const required = minimum.split('.').map(Number);
  for (let i = 0; i < required.length; i++) {
    if (actual[i] !== required[i]) return actual[i] < required[i];
  }
  return false;
}
