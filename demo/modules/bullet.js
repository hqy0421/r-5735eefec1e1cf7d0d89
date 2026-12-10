function bulletFactory(resolve) {
  const normalize = resolve('normalize');
  return names => names.map((name, index) => (index + 1) + ' ' + normalize(name)).join(' · ');
}
