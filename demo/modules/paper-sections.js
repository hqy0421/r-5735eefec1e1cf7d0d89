// 同一份源码同时登记标准排版与内部附页两个具名工厂片段。
// 构建只抽取被计划引用的片段；未交付的片段字节不进入成品，也不算作混入。

// @fragment-start paper-standard
function standardSectionFactory(resolve) {
  const normalize = resolve('normalize');
  return title => '标准排版 / ' + normalize(title) + ' / 封面、展品明细、索引';
}
// @fragment-end paper-standard

// @fragment-start paper-insert
function internalInsertFactory(resolve) {
  const normalize = resolve('normalize');
  return title => '内部附页 / ' + normalize(title) + ' / 仅供工作室核样的补页';
}
// @fragment-end paper-insert
