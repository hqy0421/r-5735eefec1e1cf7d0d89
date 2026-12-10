function sampleFactory(resolve) {
  const normalize = resolve('normalize');
  return title => normalize(title) + ' / 样品注记：阴干一天后复测';
}
