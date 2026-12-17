// 单位换算 + 尺码换算。
// 单位数据从 Swift 版 UnitEngine 对齐（保留旧的 id 与别名，新增的单位沿用 Swift 语义）；
// 尺码表（7 张）与匹配逻辑移植自 Swift 版 SizeEngine / SizeCharts。

const CATEGORIES = [
  {
    id: 'data', name: '数据大小', base: 'B', units: [
      { id: 'bit', name: '比特', symbol: 'bit', factor: 1 / 8, aliases: ['b', 'bit', '比特', '位'], common: true },
      { id: 'B', name: '字节', symbol: 'B', factor: 1, aliases: ['B', 'byte', '字节'], common: true },
      { id: 'KB', name: '千字节', symbol: 'KB', factor: 1000, aliases: ['KB', 'kB', 'kb', '千字节'], common: true },
      { id: 'MB', name: '兆字节', symbol: 'MB', factor: 1000 ** 2, aliases: ['MB'], common: true },
      { id: 'GB', name: '吉字节', symbol: 'GB', factor: 1000 ** 3, aliases: ['GB'], common: true },
      { id: 'TB', name: '太字节', symbol: 'TB', factor: 1000 ** 4, aliases: ['TB'], common: true },
      { id: 'PB', name: '拍字节', symbol: 'PB', factor: 1000 ** 5, aliases: ['PB'] },
      { id: 'EB', name: '艾字节', symbol: 'EB', factor: 1000 ** 6, aliases: ['EB', 'eb'] },
      { id: 'KiB', name: '千字节(二进制)', symbol: 'KiB', factor: 1024, aliases: ['KiB', 'kib'], note: '1 KiB = 1024 B' },
      { id: 'MiB', name: '兆字节(二进制)', symbol: 'MiB', factor: 1024 ** 2, aliases: ['MiB', 'mib'] },
      { id: 'GiB', name: '吉字节(二进制)', symbol: 'GiB', factor: 1024 ** 3, aliases: ['GiB', 'gib'] },
      { id: 'TiB', name: '太字节(二进制)', symbol: 'TiB', factor: 1024 ** 4, aliases: ['TiB', 'tib'] },
      { id: 'PiB', name: '拍字节(二进制)', symbol: 'PiB', factor: 1024 ** 5, aliases: ['PiB', 'pib'] },
      { id: 'EiB', name: '艾字节(二进制)', symbol: 'EiB', factor: 1024 ** 6, aliases: ['EiB', 'eib'] }
    ]
  },
  {
    id: 'dataRate', name: '数据传输速率', base: 'bps', units: [
      { id: 'bps', name: '比特/秒', symbol: 'bps', factor: 1, aliases: ['bps', 'b/s', 'bit/s'], common: true },
      { id: 'Kbps', name: '千比特/秒', symbol: 'Kbps', factor: 1000, aliases: ['Kbps', 'kbps', 'kbit/s', 'kb/s'], common: true },
      { id: 'Mbps', name: '兆比特/秒', symbol: 'Mbps', factor: 1000 ** 2, aliases: ['Mbps', 'mbit/s'], common: true },
      { id: 'Gbps', name: '吉比特/秒', symbol: 'Gbps', factor: 1000 ** 3, aliases: ['Gbps', 'gbit/s'], common: true },
      { id: 'Tbps', name: '太比特/秒', symbol: 'Tbps', factor: 1000 ** 4, aliases: ['Tbps', 'tbit/s'] },
      { id: 'Bps', name: '字节/秒', symbol: 'B/s', factor: 8, aliases: ['B/s', 'Bps', 'byte/s'], common: true },
      { id: 'KBps', name: '千字节/秒', symbol: 'KB/s', factor: 8 * 1000, aliases: ['KB/s', 'KBps', 'kB/s', 'kBs'], common: true },
      { id: 'MBps', name: '兆字节/秒', symbol: 'MB/s', factor: 8 * 1000 ** 2, aliases: ['MB/s', 'MBps', 'MBs'], common: true },
      { id: 'GBps', name: '吉字节/秒', symbol: 'GB/s', factor: 8 * 1000 ** 3, aliases: ['GB/s', 'GBps', 'GBs'], common: true },
      { id: 'Kibps', name: '千比特/秒(二进制)', symbol: 'Kibps', factor: 1024, aliases: ['Kibps', 'kibps'] },
      { id: 'Mibps', name: '兆比特/秒(二进制)', symbol: 'Mibps', factor: 1024 ** 2, aliases: ['Mibps', 'mibps'] },
      { id: 'Gibps', name: '吉比特/秒(二进制)', symbol: 'Gibps', factor: 1024 ** 3, aliases: ['Gibps', 'gibps'] },
      { id: 'KiBps', name: '千字节/秒(二进制)', symbol: 'KiB/s', factor: 8 * 1024, aliases: ['KiB/s', 'KiBps', 'KiBs'] },
      { id: 'MiBps', name: '兆字节/秒(二进制)', symbol: 'MiB/s', factor: 8 * 1024 ** 2, aliases: ['MiB/s', 'MiBps', 'MiBs'] },
      { id: 'GiBps', name: '吉字节/秒(二进制)', symbol: 'GiB/s', factor: 8 * 1024 ** 3, aliases: ['GiB/s', 'GiBps', 'GiBs'] }
    ]
  },
  {
    id: 'time', name: '时间', base: 's', units: [
      { id: 'ns', name: '纳秒', symbol: 'ns', factor: 1e-9, aliases: ['ns', '纳秒'] },
      { id: 'us', name: '微秒', symbol: 'µs', factor: 1e-6, aliases: ['us', 'µs', 'μs', '微秒'] },
      { id: 'ms', name: '毫秒', symbol: 'ms', factor: 1e-3, aliases: ['ms', '毫秒'] },
      { id: 's', name: '秒', symbol: 's', factor: 1, aliases: ['s', 'sec', '秒'], common: true },
      { id: 'min', name: '分钟', symbol: 'min', factor: 60, aliases: ['min', '分钟', '分'], common: true },
      { id: 'h', name: '小时', symbol: 'h', factor: 3600, aliases: ['h', 'hr', '小时', '时'], common: true },
      { id: 'd', name: '天', symbol: 'd', factor: 86400, aliases: ['d', 'day', '天', '日'], common: true },
      { id: 'wk', name: '周', symbol: 'wk', factor: 604800, aliases: ['wk', '周', '星期'], common: true },
      { id: 'mo', name: '月(30天)', symbol: 'mo', factor: 2592000, aliases: ['mo', 'month', '月'] },
      { id: 'yr', name: '年(365天)', symbol: 'yr', factor: 31536000, aliases: ['yr', 'year', '年'], common: true },
      { id: 'leapYr', name: '闰年(366天)', symbol: 'yr(闰)', factor: 31622400, aliases: ['leapYr', '闰年'] },
      { id: 'decade', name: '十年', symbol: 'decade', factor: 315576000, aliases: ['decade'] },
      { id: 'century', name: '世纪', symbol: 'century', factor: 3155760000, aliases: ['century', '世纪'] }
    ]
  },
  {
    id: 'angle', name: '角度', base: 'deg', units: [
      { id: 'deg', name: '度', symbol: '°', factor: 1, aliases: ['deg', '°', '度'], common: true },
      { id: 'rad', name: '弧度', symbol: 'rad', factor: 180 / Math.PI, aliases: ['rad', '弧度'], common: true },
      { id: 'mrad', name: '毫弧度', symbol: 'mrad', factor: 180 / Math.PI / 1000, aliases: ['mrad', '毫弧度'] },
      { id: 'grad', name: '百分度', symbol: 'grad', factor: 0.9, aliases: ['grad', 'gon', '梯度'] },
      { id: 'arcmin', name: '角分', symbol: '′', factor: 1 / 60, aliases: ['arcmin', "'", '′', '弧分'] },
      { id: 'arcsec', name: '角秒', symbol: '″', factor: 1 / 3600, aliases: ['arcsec', '″', '弧秒'] },
      { id: 'turn', name: '圈', symbol: 'turn', factor: 360, aliases: ['turn', '转', 'rev', '圈'] },
      { id: 'rightAngle', name: '直角', symbol: '∟', factor: 90, aliases: ['rightAngle', '直角'] },
      { id: 'mil', name: '密位', symbol: 'mil', factor: 0.05625, aliases: ['mil', '密位'] }
    ]
  },
  {
    id: 'length', name: '长度', base: 'm', units: [
      { id: 'mm', name: '毫米', symbol: 'mm', factor: 0.001, aliases: ['mm', '毫米'], common: true },
      { id: 'cm', name: '厘米', symbol: 'cm', factor: 0.01, aliases: ['cm', '厘米', '公分'], common: true },
      { id: 'dm', name: '分米', symbol: 'dm', factor: 0.1, aliases: ['dm', '分米'] },
      { id: 'm', name: '米', symbol: 'm', factor: 1, aliases: ['m', '米'], common: true },
      { id: 'km', name: '千米', symbol: 'km', factor: 1000, aliases: ['km', '千米', '公里'], common: true },
      { id: 'um', name: '微米', symbol: 'μm', factor: 1e-6, aliases: ['um', 'µm', 'μm', '微米'] },
      { id: 'nm', name: '纳米', symbol: 'nm', factor: 1e-9, aliases: ['nm', '纳米'] },
      { id: 'pm', name: '皮米', symbol: 'pm', factor: 1e-12, aliases: ['pm', '皮米'] },
      { id: 'in', name: '英寸', symbol: 'in', factor: 0.0254, aliases: ['in', 'inch', '英寸', '吋'], common: true },
      { id: 'ft', name: '英尺', symbol: 'ft', factor: 0.3048, aliases: ['ft', 'foot', '英尺', '呎'], common: true },
      { id: 'yd', name: '码', symbol: 'yd', factor: 0.9144, aliases: ['yd', 'yard', '码'], common: true },
      { id: 'mi', name: '英里', symbol: 'mi', factor: 1609.344, aliases: ['mi', 'mile', '英里', '迈'], common: true },
      { id: 'nmi', name: '海里', symbol: 'nmi', factor: 1852, aliases: ['nmi', '海里'] },
      { id: 'li', name: '市里', symbol: '里', factor: 500, aliases: ['li', '市里', '里'] },
      { id: 'chi', name: '市尺', symbol: '尺', factor: 1 / 3, aliases: ['chi', '市尺', '尺'] },
      { id: 'cun', name: '市寸', symbol: '寸', factor: 1 / 30, aliases: ['cun', '市寸', '寸'] },
      { id: 'zhang', name: '丈', symbol: '丈', factor: 10 / 3, aliases: ['zhang', '丈'] },
      { id: 'ly', name: '光年', symbol: 'ly', factor: 9460730472580800, aliases: ['ly', '光年'] },
      { id: 'AU', name: '天文单位', symbol: 'AU', factor: 149597870700, aliases: ['AU', 'au', '天文单位'] },
      { id: 'pc', name: '秒差距', symbol: 'pc', factor: 30856775814913670, aliases: ['pc', '秒差距'] }
    ]
  },
  {
    id: 'mass', name: '质量', base: 'kg', units: [
      { id: 'mg', name: '毫克', symbol: 'mg', factor: 1e-6, aliases: ['mg', '毫克'] },
      { id: 'g', name: '克', symbol: 'g', factor: 0.001, aliases: ['g', '克'], common: true },
      { id: 'kg', name: '千克', symbol: 'kg', factor: 1, aliases: ['kg', '千克', '公斤'], common: true },
      { id: 't', name: '吨', symbol: 't', factor: 1000, aliases: ['t', '吨', '公吨'], common: true },
      { id: 'oz', name: '盎司', symbol: 'oz', factor: 0.028349523125, aliases: ['oz', '盎司'] },
      { id: 'lb', name: '磅', symbol: 'lb', factor: 0.45359237, aliases: ['lb', 'lbs', '磅'], common: true },
      { id: 'jin', name: '斤', symbol: '斤', factor: 0.5, aliases: ['jin', '斤', '市斤'] },
      { id: 'liang', name: '两', symbol: '两', factor: 0.05, aliases: ['liang', '两'] },
      { id: 'qian', name: '钱', symbol: '钱', factor: 0.005, aliases: ['qian', '钱'] },
      { id: 'dan', name: '担', symbol: '担', factor: 50, aliases: ['dan', '担'] },
      { id: 'ug', name: '微克', symbol: 'μg', factor: 1e-9, aliases: ['ug', 'µg', 'μg', '微克'] },
      { id: 'ct', name: '克拉', symbol: 'ct', factor: 0.0002, aliases: ['ct', 'carat', '克拉'] },
      { id: 'st', name: '英石', symbol: 'st', factor: 6.35029318, aliases: ['st', 'stone', '英石'] },
      { id: 'tonUS', name: '短吨', symbol: 'ton(US)', factor: 907.18474, aliases: ['tonUS', 'ton(US)', '短吨'] },
      { id: 'tonUK', name: '长吨', symbol: 'ton(UK)', factor: 1016.0469088, aliases: ['tonUK', 'ton(UK)', '长吨'] }
    ]
  },
  {
    id: 'area', name: '面积', base: 'm2', units: [
      { id: 'mm2', name: '平方毫米', symbol: 'mm²', factor: 1e-6, aliases: ['mm2', 'mm²'] },
      { id: 'cm2', name: '平方厘米', symbol: 'cm²', factor: 1e-4, aliases: ['cm2', 'cm²'], common: true },
      { id: 'dm2', name: '平方分米', symbol: 'dm²', factor: 0.01, aliases: ['dm2', 'dm²'] },
      { id: 'm2', name: '平方米', symbol: 'm²', factor: 1, aliases: ['m2', 'm²', '平米', '平方'], common: true },
      { id: 'km2', name: '平方千米', symbol: 'km²', factor: 1e6, aliases: ['km2', 'km²', '平方公里'], common: true },
      { id: 'ha', name: '公顷', symbol: 'ha', factor: 10000, aliases: ['ha', '公顷'], common: true },
      { id: 'are', name: '公亩', symbol: 'a', factor: 100, aliases: ['are', '公亩'] },
      { id: 'mu', name: '亩', symbol: '亩', factor: 666.6666666666666, aliases: ['mu', '亩'], common: true },
      { id: 'acre', name: '英亩', symbol: 'acre', factor: 4046.8564224, aliases: ['acre', 'ac', '英亩'], common: true },
      { id: 'mi2', name: '平方英里', symbol: 'mi²', factor: 2589988.110336, aliases: ['mi2', 'mi²', '平方英里'] },
      { id: 'yd2', name: '平方码', symbol: 'yd²', factor: 0.83612736, aliases: ['yd2', 'yd²', '平方码'] },
      { id: 'ft2', name: '平方英尺', symbol: 'ft²', factor: 0.09290304, aliases: ['ft2', 'ft²', '平方英尺'] },
      { id: 'in2', name: '平方英寸', symbol: 'in²', factor: 0.00064516, aliases: ['in2', 'in²', '平方英寸'] },
      { id: 'chi2', name: '平方尺', symbol: '尺²', factor: 1 / 9, aliases: ['chi2', '尺²', '平方尺'] }
    ]
  },
  {
    id: 'volume', name: '体积', base: 'L', units: [
      { id: 'ml', name: '毫升', symbol: 'mL', factor: 0.001, aliases: ['ml', 'mL', '毫升'] },
      { id: 'cL', name: '厘升', symbol: 'cL', factor: 0.01, aliases: ['cL', 'cl', '厘升'] },
      { id: 'dL', name: '分升', symbol: 'dL', factor: 0.1, aliases: ['dL', 'dl', '分升'] },
      { id: 'L', name: '升', symbol: 'L', factor: 1, aliases: ['L', 'l', '升', '公升'], common: true },
      { id: 'cm3', name: '立方厘米', symbol: 'cm³', factor: 0.001, aliases: ['cm3', 'cm³', '立方厘米'] },
      { id: 'mm3', name: '立方毫米', symbol: 'mm³', factor: 1e-6, aliases: ['mm3', 'mm³', '立方毫米'] },
      { id: 'm3', name: '立方米', symbol: 'm³', factor: 1000, aliases: ['m3', 'm³', '立方米'], common: true },
      { id: 'in3', name: '立方英寸', symbol: 'in³', factor: 0.016387064, aliases: ['in3', 'in³', '立方英寸'] },
      { id: 'ft3', name: '立方英尺', symbol: 'ft³', factor: 28.316846592, aliases: ['ft3', 'ft³', '立方英尺'] },
      { id: 'yd3', name: '立方码', symbol: 'yd³', factor: 764.554857984, aliases: ['yd3', 'yd³', '立方码'] },
      { id: 'gal', name: '美制加仑', symbol: 'gal', factor: 3.785411784, aliases: ['gal', '加仑', '加仑(美)'], common: true },
      { id: 'galUK', name: '英制加仑', symbol: 'gal(UK)', factor: 4.54609, aliases: ['galUK', 'gal(UK)', '加仑(英)'] },
      { id: 'qt', name: '美制夸脱', symbol: 'qt', factor: 0.946352946, aliases: ['qt', '夸脱(美)'] },
      { id: 'pt', name: '美制品脱', symbol: 'pt', factor: 0.473176473, aliases: ['pt', '品脱(美)'] },
      { id: 'floz', name: '液量盎司(美)', symbol: 'fl oz', factor: 0.0295735295625, aliases: ['floz', 'fl oz', '液量盎司'] },
      { id: 'cup', name: '杯', symbol: 'cup', factor: 0.2365882365, aliases: ['cup', '杯', '杯(美)'] },
      { id: 'tbsp', name: '汤匙', symbol: 'tbsp', factor: 0.01478676478125, aliases: ['tbsp', '汤匙'] },
      { id: 'tsp', name: '茶匙', symbol: 'tsp', factor: 0.00492892159375, aliases: ['tsp', '茶匙'] },
      { id: 'bbl', name: '桶(石油)', symbol: 'bbl', factor: 158.987294928, aliases: ['bbl', '桶'] }
    ]
  },
  {
    id: 'speed', name: '速度', base: 'm/s', units: [
      { id: 'mps', name: '米/秒', symbol: 'm/s', factor: 1, aliases: ['m/s', 'mps'], common: true },
      { id: 'kmh', name: '千米/时', symbol: 'km/h', factor: 1 / 3.6, aliases: ['km/h', 'kmh', 'kph', '码(口语)'], common: true },
      { id: 'mph', name: '英里/时', symbol: 'mph', factor: 0.44704, aliases: ['mph'], common: true },
      { id: 'knot', name: '节', symbol: 'kn', factor: 0.5144444444444445, aliases: ['kn', 'knot', '节'], common: true },
      { id: 'ftps', name: '英尺/秒', symbol: 'ft/s', factor: 0.3048, aliases: ['ft/s', 'ftps'] },
      { id: 'kmps', name: '千米/秒', symbol: 'km/s', factor: 1000, aliases: ['km/s', 'kmps'] },
      { id: 'mach', name: '马赫', symbol: 'Ma', factor: 340.3, aliases: ['mach', 'Ma', '马赫'], note: '海平面 15°C 声速' },
      { id: 'lightSpeed', name: '真空光速', symbol: 'c', factor: 299792458, aliases: ['lightSpeed', '光速'] }
    ]
  },
  {
    id: 'pressure', name: '压强', base: 'Pa', units: [
      { id: 'Pa', name: '帕斯卡', symbol: 'Pa', factor: 1, aliases: ['Pa', '帕', '帕斯卡'], common: true },
      { id: 'kPa', name: '千帕', symbol: 'kPa', factor: 1000, aliases: ['kPa'], common: true },
      { id: 'MPa', name: '兆帕', symbol: 'MPa', factor: 1e6, aliases: ['MPa'], common: true },
      { id: 'bar', name: '巴', symbol: 'bar', factor: 1e5, aliases: ['bar', '巴'], common: true },
      { id: 'mbar', name: '毫巴', symbol: 'mbar', factor: 100, aliases: ['mbar', '毫巴'] },
      { id: 'atm', name: '标准大气压', symbol: 'atm', factor: 101325, aliases: ['atm'], common: true },
      { id: 'mmHg', name: '毫米汞柱', symbol: 'mmHg', factor: 133.322387415, aliases: ['mmHg'], common: true },
      { id: 'Torr', name: '托', symbol: 'Torr', factor: 133.32236842105263, aliases: ['Torr', 'torr', '托'] },
      { id: 'psi', name: '磅/平方英寸', symbol: 'psi', factor: 6894.757293168, aliases: ['psi'], common: true },
      { id: 'kgfcm2', name: '千克力/平方厘米', symbol: 'kgf/cm²', factor: 98066.5, aliases: ['kgf/cm2', 'kgf/cm²', 'kgfcm2'] }
    ]
  },
  {
    id: 'energy', name: '能量', base: 'J', units: [
      { id: 'J', name: '焦耳', symbol: 'J', factor: 1, aliases: ['J', '焦', '焦耳'], common: true },
      { id: 'kJ', name: '千焦', symbol: 'kJ', factor: 1000, aliases: ['kJ'], common: true },
      { id: 'cal', name: '卡', symbol: 'cal', factor: 4.184, aliases: ['cal', '卡', '卡路里'] },
      { id: 'kcal', name: '千卡', symbol: 'kcal', factor: 4184, aliases: ['kcal', '大卡', '千卡'], common: true },
      { id: 'Wh', name: '瓦时', symbol: 'Wh', factor: 3600, aliases: ['Wh'] },
      { id: 'kWh', name: '千瓦时', symbol: 'kWh', factor: 3600000, aliases: ['kWh', '度'], common: true },
      { id: 'eV', name: '电子伏', symbol: 'eV', factor: 1.602176634e-19, aliases: ['eV', '电子伏'] },
      { id: 'BTU', name: '英热单位', symbol: 'BTU', factor: 1055.05585262, aliases: ['BTU', 'btu', '英热单位'] },
      { id: 'erg', name: '尔格', symbol: 'erg', factor: 1e-7, aliases: ['erg', '尔格'] },
      { id: 'ftlb', name: '英尺磅', symbol: 'ft·lb', factor: 1.3558179483314003, aliases: ['ft·lb', 'ftlb', '英尺磅'] }
    ]
  },
  {
    id: 'power', name: '功率', base: 'W', units: [
      { id: 'W', name: '瓦', symbol: 'W', factor: 1, aliases: ['W', '瓦', '瓦特'], common: true },
      { id: 'kW', name: '千瓦', symbol: 'kW', factor: 1000, aliases: ['kW'], common: true },
      { id: 'MW', name: '兆瓦', symbol: 'MW', factor: 1e6, aliases: ['MW'], common: true },
      { id: 'hp', name: '机械马力', symbol: 'hp', factor: 745.6998715823, aliases: ['hp', '马力'], common: true },
      { id: 'PS', name: '公制马力', symbol: 'PS', factor: 735.49875, aliases: ['PS', '公制马力', '匹'], common: true },
      { id: 'BTUh', name: '英热单位/小时', symbol: 'BTU/h', factor: 0.29307107017, aliases: ['BTU/h', 'BTUh'] },
      { id: 'cals', name: '卡/秒', symbol: 'cal/s', factor: 4.184, aliases: ['cal/s', 'cals'] },
      { id: 'kcalh', name: '千卡/小时', symbol: 'kcal/h', factor: 1.163, aliases: ['kcal/h', 'kcalh'] }
    ]
  },
  {
    id: 'frequency', name: '频率', base: 'Hz', units: [
      { id: 'Hz', name: '赫兹', symbol: 'Hz', factor: 1, aliases: ['Hz'], common: true },
      { id: 'kHz', name: '千赫', symbol: 'kHz', factor: 1000, aliases: ['kHz'], common: true },
      { id: 'MHz', name: '兆赫', symbol: 'MHz', factor: 1e6, aliases: ['MHz'], common: true },
      { id: 'GHz', name: '吉赫', symbol: 'GHz', factor: 1e9, aliases: ['GHz'], common: true },
      { id: 'THz', name: '太赫兹', symbol: 'THz', factor: 1e12, aliases: ['THz'] },
      { id: 'rpm', name: '转/分钟', symbol: 'rpm', factor: 1 / 60, aliases: ['rpm', '转/分'] }
    ]
  },
  {
    id: 'temperature', name: '温度', base: '°C', special: true, units: [
      { id: 'C', name: '摄氏度', symbol: '°C', aliases: ['C', '°C', '℃', '摄氏度', '摄氏'], common: true },
      { id: 'F', name: '华氏度', symbol: '°F', aliases: ['F', '°F', '℉', '华氏度', '华氏'], common: true },
      { id: 'K', name: '开尔文', symbol: 'K', aliases: ['K', '开尔文', '开氏'], common: true },
      { id: 'R', name: '兰氏度', symbol: '°R', aliases: ['R', '°R', '兰氏度'] },
      { id: 'Re', name: '列氏度', symbol: '°Ré', aliases: ['Re', '°Ré', '列氏度'] }
    ]
  }
];

function unitMap(category) {
  const exact = new Map();
  const lower = new Map();
  for (const unit of category.units) {
    for (const key of [unit.id, ...(unit.aliases || [])]) {
      if (!exact.has(key)) exact.set(key, unit);
      const lowered = key.toLowerCase();
      if (!lower.has(lowered)) lower.set(lowered, unit);
    }
  }
  return { exact, lower };
}
const UNIT_MAPS = new Map(CATEGORIES.map((category) => [category.id, unitMap(category)]));

function findUnitInCategory(category, suffix) {
  const maps = UNIT_MAPS.get(category.id) || unitMap(category);
  return maps.exact.get(suffix) || maps.lower.get(suffix.toLowerCase()) || null;
}

function parseInput(text) {
  const source = String(text || '').trim();
  const match = source.match(/^([+-]?(?:\d[\d,._]*(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(.*)$/);
  if (!match) return null;
  const value = Number(match[1].replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  const suffix = match[2].trim();
  if (!suffix) return { value, category: null, unit: null };
  for (const category of CATEGORIES) {
    const unit = findUnitInCategory(category, suffix);
    if (unit) return { value, category, unit };
  }
  return { value, category: null, unit: null };
}

function toBase(category, unit, value) {
  if (category.special) {
    if (unit.id === 'F') return (value - 32) * 5 / 9;
    if (unit.id === 'K') return value - 273.15;
    if (unit.id === 'R') return (value - 491.67) * 5 / 9;
    if (unit.id === 'Re') return value * 1.25;
    return value;
  }
  return value * unit.factor;
}
function fromBase(category, unit, base) {
  if (category.special) {
    if (unit.id === 'F') return base * 9 / 5 + 32;
    if (unit.id === 'K') return base + 273.15;
    if (unit.id === 'R') return (base + 273.15) * 9 / 5;
    if (unit.id === 'Re') return base / 1.25;
    return base;
  }
  return base / unit.factor;
}

function formatNumber(value) {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1e15 || abs < 1e-6) return value.toExponential(6).replace(/\.?0+e/, 'e');
  const rounded = Number(value.toPrecision(10));
  return rounded.toLocaleString('en-US', { maximumFractionDigits: 10, useGrouping: false });
}

function convert(payload) {
  const parsed = parseInput(payload.input);
  const requested = CATEGORIES.find((item) => item.id === payload.category) || CATEGORIES[0];
  const category = parsed && parsed.unit && parsed.category ? parsed.category : requested;
  const text = String(payload.input ?? '').trim();
  const numericOnly = parsed && !parsed.unit ? parsed.value : Number(text.replace(/,/g, ''));
  let value = numericOnly;
  let fromUnit = category.units.find((unit) => unit.id === payload.from) || category.units[0];
  if (parsed && parsed.unit) {
    if (parsed.category) {
      value = parsed.value;
      fromUnit = parsed.unit;
    }
  }
  if (!Number.isFinite(value)) return { error: '认不出这个写法' };
  const base = toBase(category, fromUnit, value);
  const keyword = String(payload.keyword || '').trim().toLowerCase();
  const rows = category.units
    .map((unit) => {
      const amount = fromBase(category, unit, base);
      return {
        id: unit.id, name: unit.name, symbol: unit.symbol,
        value: amount, formatted: `${formatNumber(amount)} ${unit.symbol}`,
        isSource: unit.id === fromUnit.id, isBase: unit.id === category.base,
        common: Boolean(unit.common), note: unit.note || '',
        _search: [unit.name, unit.symbol, unit.id, ...(unit.aliases || []), `${formatNumber(amount)} ${unit.symbol}`].join(' ').toLowerCase()
      };
    })
    .filter((row) => !keyword || row._search.includes(keyword))
    .map(({ _search, ...row }) => row);
  return {
    category: { id: category.id, name: category.name },
    fromUnit: { id: fromUnit.id, name: fromUnit.name, symbol: fromUnit.symbol },
    value, rows
  };
}

// ---------------------------------------------------------------------------
// 尺码换算（SizeEngine / SizeCharts / SizePanel 的移植）
// ---------------------------------------------------------------------------

function sizeText(value) {
  if (Math.abs(Math.round(value) - value) < 0.001) return String(Math.round(value));
  return value.toFixed(1);
}
function roundHalf(value) {
  return Math.round(value * 2) / 2;
}
function normalizedSize(text) {
  let value = String(text ?? '').trim().toLowerCase().replace(/ /g, '').replace(/\u3000/g, '');
  if (value.endsWith('码') || value.endsWith('号')) value = value.slice(0, -1);
  return value;
}

const COLS = {
  foot: { id: 'foot', title: '脚长 cm', aliases: ['脚长', '足长', 'foot'], width: 78, isMeasurement: true },
  cnShoe: { id: 'cnShoe', title: '中国码 mm', aliases: ['中国', '国内', '国标', 'cn', '毫米', 'mm'], width: 76, isMeasurement: true },
  eu: { id: 'eu', title: '欧码', aliases: ['欧洲', '欧洲码', '欧', 'eu'], width: 54 },
  usMen: { id: 'usMen', title: '美码 男', aliases: ['美码男', '美男', 'us男', 'usm'], width: 64 },
  usWomen: { id: 'usWomen', title: '美码 女', aliases: ['美码女', '美女', 'us女', 'usw'], width: 64 },
  us: { id: 'us', title: '美码', aliases: ['美国', '美国码', '美', 'us'], width: 58 },
  uk: { id: 'uk', title: '英码', aliases: ['英国', '英国码', '英', 'uk'], width: 54 },
  cnType: { id: 'cnType', title: '中国号型', aliases: ['号型', '中国号型', '国标号型'], width: 92, isMeasurement: true },
  cn: { id: 'cn', title: '中国码', aliases: ['中国', '国内', '国内码', 'cn'], width: 58 },
  intl: { id: 'intl', title: '国际码', aliases: ['国际', '欧美码', '字母码', 'intl'], width: 58 },
  fr: { id: 'fr', title: '法码', aliases: ['法国', '法国码', 'fr'], width: 54, visibleByDefault: false },
  it: { id: 'it', title: '意码', aliases: ['意大利', '意大利码', 'it'], width: 54, visibleByDefault: false },
  bust: { id: 'bust', title: '净胸围 cm', aliases: ['胸围', '净胸围', 'bust'], width: 74, isMeasurement: true },
  waist: { id: 'waist', title: '净腰围 cm', aliases: ['腰围', '净腰围', 'waist'], width: 74, isMeasurement: true },
  hip: { id: 'hip', title: '净臀围 cm', aliases: ['臀围', '净臀围', 'hip'], width: 74, isMeasurement: true },
  jeans: { id: 'jeans', title: '牛仔裤 W in', aliases: ['牛仔裤', '牛仔', '英寸', '寸'], width: 82, isMeasurement: true },
  usPants: { id: 'usPants', title: '美码 / 英码 in', aliases: ['美码', '英码', '美国', '英国', 'w'], width: 96, isMeasurement: true },
  height: { id: 'height', title: '中国码（身高）', aliases: ['中国码', '身高', '中国', '国内', 'cm'], width: 116, isMeasurement: true },
  age: { id: 'age', title: '参考年龄', aliases: ['年龄', '岁数', 'age'], width: 74 }
};

function sizeColumn(column) {
  return {
    id: column.id, title: column.title, aliases: [...(column.aliases || [])],
    width: column.width || 62,
    isMeasurement: Boolean(column.isMeasurement),
    visibleByDefault: column.visibleByDefault !== false
  };
}
function sizeRow(id, fields, pivot) {
  const values = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== null) values[key] = String(value);
  }
  let center = pivot ?? 0;
  if (!center) {
    if (fields.bust !== undefined) center = fields.bust;
    else if (fields.waist !== undefined) center = fields.waist;
    else if (fields.height !== undefined) center = Number(fields.height);
  }
  return { id, values, pivot: center };
}

function footLength(eu) { return (eu - 2.5) / 1.5; }
function usUKCode(footCM) {
  const inches = footCM / 2.54;
  return {
    usMen: roundHalf(inches * 3 - 22.5),
    usWomen: roundHalf(inches * 3 - 21),
    uk: roundHalf(inches * 3 - 23)
  };
}
function chinaShoeCode(footCM) {
  return String(Math.round(footCM * 10 / 5) * 5);
}
function kidsUSCode(footCM) {
  const raw = roundHalf(footCM / 2.54 * 3 - 9.5);
  if (raw <= 13) return sizeText(raw);
  return `${sizeText(raw - 12.5)}Y`;
}
function kidsUKCode(footCM) {
  const raw = roundHalf(footCM / 2.54 * 3 - 10.5);
  if (raw <= 13) return sizeText(raw);
  return `${sizeText(raw - 12.5)}Y`;
}
const KID_AGE_BREAKS = [
  [11.0, '1 岁'], [12.5, '1.5 岁'], [13.5, '2 岁'], [14.5, '2.5 岁'],
  [15.5, '3 岁'], [16.5, '4 岁'], [17.5, '5 岁'], [18.5, '6 岁'],
  [19.5, '7 岁'], [20.5, '8 岁'], [21.5, '9 岁'], [22.5, '10 岁']
];
function kidAge(footCM) {
  for (const [upper, text] of KID_AGE_BREAKS) if (footCM < upper) return text;
  return '10 岁以上';
}

const adultShoeRows = [];
for (let index = 0; index <= 28; index += 1) {
  const eu = 34 + index * 0.5;
  const foot = footLength(eu);
  const code = usUKCode(foot);
  adultShoeRows.push(sizeRow(`adult-${index}`, {
    foot: sizeText(foot), cnShoe: chinaShoeCode(foot), eu: sizeText(eu),
    usMen: sizeText(code.usMen), usWomen: sizeText(code.usWomen), uk: sizeText(code.uk)
  }, foot));
}
const kidsShoeRows = [];
for (let index = 0; index <= 28; index += 1) {
  const eu = 20 + index * 0.5;
  const foot = footLength(eu);
  kidsShoeRows.push(sizeRow(`kidshoe-${index}`, {
    foot: sizeText(foot), cnShoe: chinaShoeCode(foot), eu: sizeText(eu),
    us: kidsUSCode(foot), uk: kidsUKCode(foot), age: kidAge(foot)
  }, foot));
}

const SIZE_CHARTS = [
  {
    id: 'adultShoe', title: '成人鞋码', group: 'shoe', systemImage: 'shoe', pivotColumnID: 'foot',
    columns: [COLS.foot, COLS.cnShoe, COLS.eu, COLS.usMen, COLS.usWomen, COLS.uk],
    rows: adultShoeRows,
    measure: [
      '靠墙平踩一张纸，脚跟顶住墙，笔身垂直画出最长脚趾的端点',
      '量脚跟到脚尖的距离就是脚长；两只脚都量，按大的那只买',
      '下午或傍晚量——走了一天脚会涨，早上量容易买紧'
    ],
    notes: [
      '中国码（GB/T 3293）就是脚长的毫米数，260 代表脚长 260mm；日码是同一个量的厘米写法（26.0），跟表里的脚长列一模一样。',
      '**国产鞋和欧洲品牌的鞋，同一个脚长能差一个码，这是买鞋最常踩的坑。** 网上流传的国内对照表把脚长 260mm 对到「42 码」，比真实欧洲码小一档（欧码 42 其实对应脚长 26.5cm）——因为国产鞋楦留的余量更大。所以平时穿国产 42 的人，买按 EUR 标的国际品牌常常要 42.5 甚至 43。本表的欧码按巴黎点标准算，和鞋标上的 EUR 一致。',
      '美码分男女，也是这一页最容易翻车的地方：同一双脚，女鞋要比男鞋大 1.5 个号（女 9 ≈ 男 7.5）。买中性款、男女同款、或者海淘时特别容易踩。',
      '同一列里的值只是公式算出来的标准对应，各家版型仍有出入——运动鞋、皮鞋、靴子的鞋楦余量差得不少，同一个人在不同品牌之间差半码很常见。',
      '买鞋留 0.5–1cm 余量（约一根手指宽），脚趾顶到头走两步，前掌挤不挤才是关键。'
    ]
  },
  {
    id: 'kidsShoe', title: '儿童鞋码', group: 'shoe', systemImage: 'figure.child', pivotColumnID: 'foot',
    columns: [COLS.foot, COLS.cnShoe, COLS.eu, COLS.us, COLS.uk, COLS.age],
    rows: kidsShoeRows,
    measure: [
      '让孩子站直踩在纸上，脚跟顶墙，画出最长脚趾的端点',
      '量脚长，再留 0.5–1cm 余量——太紧会顶脚，太大不跟脚容易绊倒',
      '每 2–3 个月量一次，3 岁前长得尤其快'
    ],
    notes: [
      '童鞋的国际码各品牌差异最大，优先按**脚长**选，别只看标号。表里给的是标准对应，实际下单前扫一眼品牌自己的尺码表更稳妥。',
      '美码 13 号之后进入青少年码（1Y、2Y…），所以「13」和「1Y」其实是紧挨着的——同一个数字在不同区段含义完全不同。',
      '脚长超过 21cm 左右就可以直接看成人鞋码表了，青少年鞋和成人鞋的尺码已经接上。',
      '参考年龄只是大概——同龄孩子的脚能差两三个码，量脚长才算数。'
    ]
  },
  {
    id: 'womenTop', title: '女装上衣', group: 'clothing', systemImage: 'tshirt', pivotColumnID: 'bust',
    columns: [COLS.cnType, COLS.cn, COLS.intl, COLS.eu, COLS.us, COLS.uk, COLS.fr, COLS.it, COLS.bust, COLS.waist],
    rows: [
      sizeRow('wt-0', { cnType: '150/76A', cn: 'XS', intl: 'XXS', eu: '32', us: '0', uk: '4', fr: '34', it: '36', bust: 76, waist: 62 }),
      sizeRow('wt-1', { cnType: '155/80A', cn: 'S', intl: 'XS', eu: '34', us: '2', uk: '6', fr: '36', it: '38', bust: 80, waist: 66 }),
      sizeRow('wt-2', { cnType: '160/84A', cn: 'M', intl: 'S', eu: '36', us: '4', uk: '8', fr: '38', it: '40', bust: 84, waist: 70 }),
      sizeRow('wt-3', { cnType: '165/88A', cn: 'L', intl: 'M', eu: '38', us: '6', uk: '10', fr: '40', it: '42', bust: 88, waist: 74 }),
      sizeRow('wt-4', { cnType: '170/92A', cn: 'XL', intl: 'L', eu: '40', us: '8', uk: '12', fr: '42', it: '44', bust: 92, waist: 78 }),
      sizeRow('wt-5', { cnType: '175/96A', cn: 'XXL', intl: 'XL', eu: '42', us: '10', uk: '14', fr: '44', it: '46', bust: 96, waist: 82 }),
      sizeRow('wt-6', { cnType: '180/100A', cn: '3XL', intl: 'XXL', eu: '44', us: '12', uk: '16', fr: '46', it: '48', bust: 100, waist: 86 }),
      sizeRow('wt-7', { cnType: '185/104A', cn: '4XL', intl: '3XL', eu: '46', us: '14', uk: '18', fr: '48', it: '50', bust: 104, waist: 90 })
    ],
    measure: [
      '胸围量最丰满处一圈，软尺水平、不勒不松，穿薄内衣量',
      '腰围量腰部最细处（一般在肚脐上方），正常呼吸别收腹',
      '身高光脚靠墙量，号型里的第一个数字要的就是它'
    ],
    notes: [
      '中国号型来自 GB/T 1335：斜杠前是身高、后面是净胸围加体型代号。A 是标准体（胸腰差 14–18cm），Y 偏瘦、B 偏丰满、C 更丰满。160/84A 读作「身高 160 上下、净胸围 84 上下、标准体」。',
      '**国内标码普遍比国际码大一档**：同样身材，国内吊牌写 M，欧美吊牌往往写 S。所以别拿 S/M/L 直接对，看净胸围最稳。',
      '欧码和美码之间没有精确公式，这里的对应按人体净尺寸对齐（欧码 36 ↔ 净胸围 84cm），是通行的对应关系。',
      '买欧洲品牌注意区分：法国码 = 欧码 + 2，意大利码 = 欧码 + 4（欧码 38 = 法码 40 = 意码 42）。这两列默认收起了，点上面的标签展开。',
      '连衣裙还要看身高对长度的影响；宽松版型可以按净胸围选小一档，修身版型宁大勿小。'
    ]
  },
  {
    id: 'womenBottom', title: '女装下装', group: 'clothing', systemImage: 'figure.stand', pivotColumnID: 'waist',
    columns: [COLS.cnType, COLS.cn, COLS.intl, COLS.eu, COLS.us, COLS.uk, COLS.fr, COLS.it, COLS.waist, COLS.hip, COLS.jeans],
    rows: [
      sizeRow('wb-0', { cnType: '150/60A', cn: 'XS', intl: 'XXS', eu: '32', us: '0', uk: '4', fr: '34', it: '36', waist: 60, hip: 84, jeans: '24' }),
      sizeRow('wb-1', { cnType: '155/64A', cn: 'S', intl: 'XS', eu: '34', us: '2', uk: '6', fr: '36', it: '38', waist: 64, hip: 88, jeans: '25' }),
      sizeRow('wb-2', { cnType: '160/68A', cn: 'M', intl: 'S', eu: '36', us: '4', uk: '8', fr: '38', it: '40', waist: 68, hip: 92, jeans: '27' }),
      sizeRow('wb-3', { cnType: '165/72A', cn: 'L', intl: 'M', eu: '38', us: '6', uk: '10', fr: '40', it: '42', waist: 72, hip: 96, jeans: '28' }),
      sizeRow('wb-4', { cnType: '170/76A', cn: 'XL', intl: 'L', eu: '40', us: '8', uk: '12', fr: '42', it: '44', waist: 76, hip: 100, jeans: '30' }),
      sizeRow('wb-5', { cnType: '175/80A', cn: 'XXL', intl: 'XL', eu: '42', us: '10', uk: '14', fr: '44', it: '46', waist: 80, hip: 104, jeans: '31' }),
      sizeRow('wb-6', { cnType: '180/84A', cn: '3XL', intl: 'XXL', eu: '44', us: '12', uk: '16', fr: '46', it: '48', waist: 84, hip: 108, jeans: '33' })
    ],
    measure: [
      '腰围量腰部最细处一圈，别收腹也别吸气',
      '臀围量臀部最丰满处一圈，软尺保持水平',
      '裤长从腰侧沿腿外侧量到脚踝，比尺码更容易踩坑'
    ],
    notes: [
      '下装按**净腰围**选最稳；臀围只要差得不太多，一般版型都能穿下。',
      '牛仔裤（美码 W）按英寸卖，1 英寸 = 2.54cm。腰围厘米数除以 2.54 就是大致英寸数，例如 68cm ≈ 27 英寸。',
      '高腰、中腰、低腰的腰位不同，同一个标号的实际腰围能差 2–3cm——买之前确认腰位，比确认尺码更管用。',
      '有弹力的面料可以按小一档选，无弹的西装料、牛仔布宁可大一点。'
    ]
  },
  {
    id: 'menTop', title: '男装上衣', group: 'clothing', systemImage: 'tshirt', pivotColumnID: 'bust',
    columns: [COLS.cnType, COLS.cn, COLS.intl, COLS.eu, COLS.us, COLS.uk, COLS.bust, COLS.waist],
    rows: [
      sizeRow('mt-0', { cnType: '160/80A', cn: 'XS', intl: 'XXS', eu: '42', us: '32', uk: '32', bust: 80, waist: 68 }),
      sizeRow('mt-1', { cnType: '165/84A', cn: 'S', intl: 'XS', eu: '44', us: '34', uk: '34', bust: 84, waist: 72 }),
      sizeRow('mt-2', { cnType: '170/88A', cn: 'M', intl: 'S', eu: '46', us: '36', uk: '36', bust: 88, waist: 76 }),
      sizeRow('mt-3', { cnType: '175/92A', cn: 'L', intl: 'M', eu: '48', us: '38', uk: '38', bust: 92, waist: 80 }),
      sizeRow('mt-4', { cnType: '180/96A', cn: 'XL', intl: 'L', eu: '50', us: '40', uk: '40', bust: 96, waist: 84 }),
      sizeRow('mt-5', { cnType: '185/100A', cn: 'XXL', intl: 'XL', eu: '52', us: '42', uk: '42', bust: 100, waist: 88 }),
      sizeRow('mt-6', { cnType: '190/104A', cn: '3XL', intl: 'XXL', eu: '54', us: '44', uk: '44', bust: 104, waist: 92 })
    ],
    measure: [
      '胸围量腋下最丰满处一圈，软尺水平，手臂自然下垂',
      '腰围量腰部最细处，A 体型的男装号型里，腰围通常比胸围小 12cm 左右',
      '衬衫另看领围：软尺绕脖子根部一圈，留一根手指的余量'
    ],
    notes: [
      '中国号型 170/88A 读作「身高 170 上下、净胸围 88 上下、标准体」。男装 A 体型的胸腰差约 12–16cm。',
      '欧码和美码差 10：欧码 48 = 美码 38，两者都指向同一个胸围。**这个规律只对男装成立**，女装不是这么算的。',
      '欧美男装的字母码也普遍比国内小一档：同样身材国内穿 L，欧美常常是 M。',
      '买衬衫、西装外套时还要看肩宽和袖长——胸围对了肩线不对照样不能穿。',
      '卫衣、T 恤这类宽松版型，按净胸围选到大一档通常更舒服；正装按净胸围贴身选。'
    ]
  },
  {
    id: 'menBottom', title: '男装下装', group: 'clothing', systemImage: 'figure.stand', pivotColumnID: 'waist',
    columns: [COLS.cnType, COLS.cn, COLS.intl, COLS.eu, COLS.usPants, COLS.waist, COLS.hip, COLS.jeans],
    rows: [
      sizeRow('mb-0', { cnType: '165/68A', cn: 'XS', intl: 'XXS', eu: '42', usPants: 'W27', waist: 68, hip: 92, jeans: '27' }),
      sizeRow('mb-1', { cnType: '170/72A', cn: 'S', intl: 'XS', eu: '44', usPants: 'W28', waist: 72, hip: 96, jeans: '28' }),
      sizeRow('mb-2', { cnType: '175/76A', cn: 'M', intl: 'S', eu: '46', usPants: 'W30', waist: 76, hip: 100, jeans: '30' }),
      sizeRow('mb-3', { cnType: '180/80A', cn: 'L', intl: 'M', eu: '48', usPants: 'W31', waist: 80, hip: 104, jeans: '31' }),
      sizeRow('mb-4', { cnType: '185/84A', cn: 'XL', intl: 'L', eu: '50', usPants: 'W33', waist: 84, hip: 108, jeans: '33' }),
      sizeRow('mb-5', { cnType: '190/88A', cn: 'XXL', intl: 'XL', eu: '52', usPants: 'W35', waist: 88, hip: 112, jeans: '35' })
    ],
    measure: [
      '腰围量腰部最细处一圈，别收腹；裤子腰线高低不同，量的时候对准常穿的裤腰高度',
      '臀围量臀部最丰满处一圈',
      '裤长（inseam）从裆缝沿内侧量到脚踝，比腰围更容易买错'
    ],
    notes: [
      '男裤的美码直接就是腰围英寸数（W32 = 腰围 32 英寸 ≈ 81cm），比上衣好选得多。表里给的是实测换过来的英寸数，实际下单取最接近的**偶数号**（W30、W32、W34…）往往更合。',
      '欧码（法码）和英寸的换算：欧码 46 = W30，48 = W32，50 = W34，52 = W36。',
      '裤长同样按英寸标（30、32、34），比尺码更容易忽略——腰围对了裤长不对还是穿不了。',
      '牛仔裤会稍微撑开，紧一点能穿；西装裤和休闲布裤按实际腰围选，别指望变形。'
    ]
  },
  {
    id: 'kidsCloth', title: '童装', group: 'clothing', systemImage: 'figure.child', pivotColumnID: 'height',
    columns: [COLS.height, COLS.eu, COLS.us, COLS.uk, COLS.age],
    rows: [
      sizeRow('kc-0', { height: '80', eu: '80', us: '12-18M', uk: '12-18M', age: '1 岁' }),
      sizeRow('kc-1', { height: '90', eu: '92', us: '2T', uk: '2 岁', age: '2 岁' }),
      sizeRow('kc-2', { height: '100', eu: '104', us: '3T', uk: '3 岁', age: '3 岁' }),
      sizeRow('kc-3', { height: '110', eu: '110', us: '4T', uk: '4 岁', age: '4 岁' }),
      sizeRow('kc-4', { height: '120', eu: '116', us: '5', uk: '5 岁', age: '5–6 岁' }),
      sizeRow('kc-5', { height: '130', eu: '128', us: '7', uk: '7 岁', age: '7–8 岁' }),
      sizeRow('kc-6', { height: '140', eu: '140', us: '8', uk: '8 岁', age: '9–10 岁' }),
      sizeRow('kc-7', { height: '150', eu: '152', us: '10', uk: '10 岁', age: '11–12 岁' }),
      sizeRow('kc-8', { height: '160', eu: '164', us: '12', uk: '12 岁', age: '13–14 岁' })
    ],
    measure: [
      '身高光脚靠墙量，脚跟、臀、后脑贴墙，眼睛平视',
      '体重和胸围也量一下——同样身高偏胖偏瘦要往上或往下取一档',
      '孩子长得快，按当前身高买，不用刻意买大'
    ],
    notes: [
      '中国童装码就是身高：100 码适合身高 95–105cm 的孩子（一般取 ±5cm 一个号）。',
      '欧码也是身高体系，只是标准身高点不同（98、104、110、116、128、140、152、164）。',
      '美码 / 英码用年龄加字母：T 是 toddler（幼儿），2T 就是给 2 岁左右的尺寸。跨度大，同一个 4T 在不同品牌能差半个号。',
      '童装不要贪大：太大不保暖、活动也碍事，而且还没穿合身就小了。按身高量着买最划算。'
    ]
  }
].map((chart) => ({
  ...chart,
  columns: chart.columns.map(sizeColumn),
  groups: ['shoe', 'clothing'],
  inputHint: ({
    adultShoe: '42 · EU 42 · 265mm · 26.5cm',
    kidsShoe: '28 · EU 28 · 175mm · 17.5cm',
    womenBottom: 'M · 165/72A · 38 · 72cm',
    menTop: '175/92A · L · 48 · 92cm',
    menBottom: 'L · 180/80A · W31 · 80cm',
    kidsCloth: '120 · 身高 120cm'
  })[chart.id] || 'M · 165/88A · 38 · 88cm'
}));
const SIZE_GROUPS = [
  { id: 'shoe', title: '鞋码', systemImage: 'shoe' },
  { id: 'clothing', title: '衣服', systemImage: 'tshirt' }
];

function publicChart(chart) {
  const { groups, ...rest } = chart;
  return rest;
}
function findSizeChart(id) {
  return SIZE_CHARTS.find((chart) => chart.id === id) || null;
}
function searchKeys(column) {
  return [column.id, column.title, ...(column.aliases || [])];
}
function rowValue(row, columnId) {
  return row.values[columnId] ?? '—';
}

function sizeMatch(text, column, chart) {
  const needle = normalizedSize(text);
  if (!needle) return null;
  const lowered = String(text ?? '').trim().toLowerCase();
  const candidates = new Set([needle]);
  for (const key of searchKeys(column)) {
    if (!key) continue;
    const alias = key.toLowerCase();
    if (lowered.startsWith(alias)) {
      const rest = normalizedSize(lowered.slice(alias.length));
      if (rest) candidates.add(rest);
    }
  }
  candidates.delete('');
  for (const row of chart.rows) {
    if (candidates.has(normalizedSize(rowValue(row, column.id)))) return row;
  }
  for (const row of chart.rows) {
    const rowValueText = normalizedSize(rowValue(row, column.id));
    const rowNumber = Number(rowValueText);
    if (!Number.isFinite(rowNumber) || rowValueText === '') continue;
    for (const candidate of candidates) {
      const number = Number(candidate);
      if (candidate !== '' && Number.isFinite(number) && Math.abs(rowNumber - number) < 0.001) return row;
    }
  }
  return null;
}

function measurementFrom(text) {
  const value = normalizedSize(text);
  for (const suffix of ['mm', '毫米']) {
    if (value.endsWith(suffix)) {
      const number = Number(value.slice(0, -suffix.length));
      if (Number.isFinite(number) && value.length > suffix.length) return number / 10;
    }
  }
  for (const suffix of ['cm', '厘米', '公分']) {
    if (value.endsWith(suffix)) {
      const number = Number(value.slice(0, -suffix.length));
      if (Number.isFinite(number) && value.length > suffix.length) return number;
    }
  }
  return null;
}

function nearestRow(cm, chart) {
  let best = null;
  for (const row of chart.rows) {
    if (!best || Math.abs(row.pivot - cm) < Math.abs(best.pivot - cm)) best = row;
  }
  return best;
}

function locateSize(text, chart, column) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return null;
  if (column) {
    const row = sizeMatch(trimmed, column, chart);
    if (row) return { row, column, byMeasurement: false };
  }
  const centimeters = measurementFrom(trimmed);
  if (centimeters !== null) {
    const row = nearestRow(centimeters, chart);
    if (row) {
      const pivot = chart.columns.find((item) => item.id === chart.pivotColumnID) || chart.columns[0];
      return { row, column: pivot, byMeasurement: pivot.isMeasurement };
    }
  }
  if (column && column.id === chart.pivotColumnID) {
    const numeric = normalizedSize(trimmed);
    const value = Number(numeric);
    if (numeric !== '' && Number.isFinite(value)) {
      const row = nearestRow(value, chart);
      if (row) return { row, column, byMeasurement: true };
    }
  }
  for (const candidate of chart.columns) {
    if (column && candidate.id === column.id) continue;
    const row = sizeMatch(trimmed, candidate, chart);
    if (row) return { row, column: candidate, byMeasurement: false };
  }
  const numeric = normalizedSize(trimmed);
  const value = Number(numeric);
  if (numeric !== '' && Number.isFinite(value)) {
    const row = nearestRow(value, chart);
    if (row) {
      const pivot = chart.columns.find((item) => item.id === chart.pivotColumnID) || chart.columns[0];
      return { row, column: pivot, byMeasurement: true };
    }
  }
  return null;
}

function sizeSummary(row, chart, columns) {
  return columns.map((column) => `${column.title} ${rowValue(row, column.id)}`).join(' · ');
}

function resolveSize(payload) {
  const chart = findSizeChart(payload && payload.chart);
  if (!chart) return { error: '没有这张尺码表' };
  const column = payload && payload.column
    ? chart.columns.find((item) => item.id === payload.column || item.title === payload.column) || null
    : null;
  if (payload && payload.column && !column) return { error: '这张表里没有这一列' };
  const input = String((payload && payload.input) || '').trim();
  const columns = payload && payload.showAllColumns
    ? chart.columns
    : chart.columns.filter((item) => item.visibleByDefault !== false);
  const found = locateSize(input, chart, column);
  if (!found) {
    return { chart: chart.id, input, matched: false, match: null, columns, error: input ? `认不出「${input}」` : '' };
  }
  return {
    chart: chart.id, input, matched: true,
    match: {
      rowId: found.row.id,
      columnId: found.column.id,
      columnTitle: found.column.title,
      byMeasurement: found.byMeasurement,
      row: found.row,
      summary: sizeSummary(found.row, chart, columns)
    },
    columns
  };
}

// 旧的尺码表保留给依赖 units.categories().sizes 的老界面/脚本
const SIZE_TABLES = {
  shoe: {
    name: '鞋码', columns: ['中国/欧码', '美国男', '美国女', '英国', '厘米'],
    rows: [
      ['35', '5', '5.5', '2.5', '22.5'], ['36', '5.5', '6', '3', '23'],
      ['37', '6', '6.5', '4', '23.5'], ['38', '6.5', '7', '5', '24'],
      ['39', '7', '7.5', '6', '24.5'], ['40', '7.5', '8', '6.5', '25'],
      ['41', '8', '8.5', '7.5', '25.5'], ['42', '8.5', '9', '8', '26'],
      ['43', '9.5', '10', '9', '26.5'], ['44', '10', '10.5', '9.5', '27'],
      ['45', '11', '11.5', '10.5', '27.5'], ['46', '12', '12.5', '11', '28']
    ]
  },
  clothing: {
    name: '服装尺码', columns: ['国际', '中国', '美国', '欧洲', '身高(cm)'],
    rows: [
      ['XS', 'S', 'XS', '34', '155'], ['S', 'M', 'S', '36', '160'],
      ['M', 'L', 'M', '38', '165'], ['L', 'XL', 'L', '40', '170'],
      ['XL', '2XL', 'XL', '42', '175'], ['2XL', '3XL', 'XXL', '44', '180'],
      ['3XL', '4XL', '3XL', '46', '185']
    ]
  }
};

module.exports = function register() {
  return {
    async 'units.categories'() {
      return {
        categories: CATEGORIES.map((category) => ({
          id: category.id, name: category.name,
          units: category.units.map((unit) => ({
            id: unit.id, name: unit.name, symbol: unit.symbol,
            common: Boolean(unit.common), note: unit.note || ''
          }))
        })),
        sizes: SIZE_TABLES,
        sizeGroups: SIZE_GROUPS,
        sizeCharts: SIZE_CHARTS.map(publicChart)
      };
    },
    async 'units.convert'(payload) {
      return convert(payload);
    },
    async 'units.parse'(payload) {
      const parsed = parseInput(payload.input);
      if (!parsed || !parsed.category) return { parsed: null };
      return { parsed: { value: parsed.value, categoryId: parsed.category.id, unitId: parsed.unit.id } };
    },
    async 'units.sizes'(payload) {
      const chartId = payload && payload.chart;
      const chart = chartId ? findSizeChart(chartId) : null;
      if (chartId && !chart) return { error: '没有这张尺码表' };
      return {
        groups: SIZE_GROUPS,
        charts: (chart ? [chart] : SIZE_CHARTS).map(publicChart)
      };
    },
    async 'units.sizeMatch'(payload) {
      return resolveSize(payload);
    }
  };
};

module.exports.CATEGORIES = CATEGORIES;
module.exports.parseInput = parseInput;
module.exports.convert = convert;
module.exports.SIZE_CHARTS = SIZE_CHARTS;
module.exports.SIZE_GROUPS = SIZE_GROUPS;
module.exports.locateSize = locateSize;
module.exports.getSizeChart = findSizeChart;
module.exports.sizeSummary = sizeSummary;
module.exports.formatNumber = formatNumber;
