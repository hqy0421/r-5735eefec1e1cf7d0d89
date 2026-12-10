function normalizeFactory() {
  return title => String(title).normalize('NFC').trim().replace(/\s+/gu, ' ') || '无题';
}
