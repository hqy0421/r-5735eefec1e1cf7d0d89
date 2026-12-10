function colorFactory(resolve) {
  const normalize = resolve('normalize');
  return title => '『' + normalize(title) + '』色板 / 藕荷、海蓝、苔绿';
}
