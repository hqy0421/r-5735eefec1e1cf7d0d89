function curatedFactory(resolve) {
  const shelf = resolve('shelf-index');
  const color = resolve('color-label');
  const note = resolve('sample-note');
  return title => [shelf(title), color(title), note(title)].join(' · ');
}
