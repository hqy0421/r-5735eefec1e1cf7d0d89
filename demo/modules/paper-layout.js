function layoutFactory(resolve) {
  const normalize = resolve('normalize');
  const bullets = resolve('bullet');
  return title => '展册《' + normalize(title) + '》 / ' + bullets(['封面', '展品明细', '索引']);
}
