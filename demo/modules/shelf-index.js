function shelfFactory(resolve) {
  const normalize = resolve('normalize');
  return title => '货架索引 / ' + normalize(title) + ' / 纸张、陶样、织物';
}
