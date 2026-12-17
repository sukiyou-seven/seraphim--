const crypto = require('node:crypto');
const os = require('node:os');

// 生成数据（词库、姓名单词、地区/号段/路名/公司词缀）从 Swift 参考实现原样移植。
const GENERATOR_DATA = {"zh":[["太阳","taiyang"],["月亮","yueliang"],["星星","xingxing"],["云朵","yunduo"],["彩虹","caihong"],["闪电","shandian"],["雷声","leisheng"],["雪花","xuehua"],["冰雹","bingbao"],["暴雨","baoyu"],["台风","taifeng"],["微风","weifeng"],["海浪","hailang"],["潮水","chaoshui"],["沙滩","shatan"],["贝壳","beike"],["珊瑚","shanhu"],["海星","haixing"],["海豚","haitun"],["鲸鱼","jingyu"],["鲨鱼","shayu"],["章鱼","zhangyu"],["海龟","haigui"],["水母","shuimu"],["螃蟹","pangxie"],["龙虾","longxia"],["天鹅","tiane"],["鸳鸯","yuanyang"],["白鹭","bailu"],["蜜蜂","mifeng"],["蝴蝶","hudie"],["蜻蜓","qingting"],["瓢虫","piaochong"],["蚂蚁","mayi"],["蜗牛","woniu"],["青蛙","qingwa"],["蜥蜴","xiyi"],["乌龟","wugui"],["松鼠","songshu"],["刺猬","ciwei"],["狐狸","huli"],["野鹿","yelu"],["羚羊","lingyang"],["斑马","banma"],["骆驼","luotuo"],["熊猫","xiongmao"],["老虎","laohu"],["狮子","shizi"],["大象","daxiang"],["猴子","houzi"],["兔子","tuzi"],["麻雀","maque"],["鸽子","gezi"],["猫头鹰","maotouying"],["孔雀","kongque"],["鹦鹉","yingwu"],["森林","senlin"],["竹林","zhulin"],["草原","caoyuan"],["沙漠","shamo"],["山谷","shangu"],["瀑布","pubu"],["火山","huoshan"],["溪流","xiliu"],["西瓜","xigua"],["苹果","pingguo"],["香蕉","xiangjiao"],["葡萄","putao"],["草莓","caomei"],["柠檬","ningmeng"],["樱桃","yingtao"],["菠萝","boluo"],["桃子","taozi"],["橘子","juzi"],["椰子","yezi"],["芒果","mangguo"],["荔枝","lizhi"],["石榴","shiliu"],["番茄","fanqie"],["黄瓜","huanggua"],["土豆","tudou"],["南瓜","nangua"],["茄子","qiezi"],["玉米","yumi"],["豌豆","wandou"],["花生","huasheng"],["核桃","hetao"],["栗子","lizi"],["蘑菇","mogu"],["白菜","baicai"],["萝卜","luobo"],["洋葱","yangcong"],["辣椒","lajiao"],["菠菜","bocai"],["面包","mianbao"],["蛋糕","dangao"],["饼干","binggan"],["巧克力","qiaokeli"],["冰淇淋","bingqilin"],["布丁","buding"],["糖果","tangguo"],["蜂蜜","fengmi"],["酸奶","suannai"],["豆浆","doujiang"],["火锅","huoguo"],["烧烤","shaokao"],["饺子","jiaozi"],["包子","baozi"],["面条","miantiao"],["炒饭","chaofan"],["砂锅","shaguo"],["米粥","mizhou"],["汤圆","tangyuan"],["月饼","yuebing"],["粽子","zongzi"],["汉堡","hanbao"],["薯条","shutiao"],["披萨","pisa"],["寿司","shousi"],["拉面","lamian"],["烤鱼","kaoyu"],["爆米花","baomihua"],["棉花糖","mianhuatang"],["棒棒糖","bangbangtang"],["果酱","guojiang"],["泡面","paomian"],["米线","mixian"],["咖啡","kafei"],["雨伞","yusan"],["雨衣","yuyi"],["水杯","shuibei"],["茶壶","chahu"],["钥匙","yaoshi"],["钱包","qianbao"],["背包","beibao"],["手套","shoutao"],["围巾","weijin"],["帽子","maozi"],["眼镜","yanjing"],["手表","shoubiao"],["台灯","taideng"],["蜡烛","lazhu"],["枕头","zhentou"],["被子","beizi"],["床单","chuangdan"],["毛巾","maojin"],["牙刷","yashua"],["梳子","shuzi"],["镜子","jingzi"],["肥皂","feizao"],["拖鞋","tuoxie"],["球鞋","qiuxie"],["衬衫","chenshan"],["毛衣","maoyi"],["外套","waitao"],["领带","lingdai"],["裙子","qunzi"],["袜子","wazi"],["墨镜","mojing"],["口罩","kouzhao"],["发夹","fajia"],["手链","shoulian"],["行李箱","xinglixiang"],["笔记本","bijiben"],["铅笔","qianbi"],["橡皮","xiangpi"],["尺子","chizi"],["剪刀","jiandao"],["胶带","jiaodai"],["文件夹","wenjianjia"],["沙发","shafa"],["书桌","shuzhuo"],["椅子","yizi"],["衣柜","yigui"],["冰箱","bingxiang"],["洗衣机","xiyiji"],["空调","kongtiao"],["风扇","fengshan"],["微波炉","weibolu"],["电饭锅","dianfanguo"],["收音机","shouyinji"],["音响","yinxiang"],["遥控器","yaokongqi"],["插座","chazuo"],["手电筒","shoudiantong"],["充电器","chongdianqi"],["耳机","erji"],["键盘","jianpan"],["鼠标","shubiao"],["保温杯","baowenbei"],["筷子","kuaizi"],["盘子","panzi"],["朋友","pengyou"],["老师","laoshi"],["同学","tongxue"],["邻居","linju"],["医生","yisheng"],["护士","hushi"],["厨师","chushi"],["司机","siji"],["画家","huajia"],["歌手","geshou"],["作家","zuojia"],["演员","yanyuan"],["农夫","nongfu"],["渔夫","yufu"],["木匠","mujiang"],["船长","chuanzhang"],["邮差","youchai"],["魔术师","moshushi"],["小丑","xiaochou"],["队长","duizhang"],["教练","jiaolian"],["对手","duishou"],["伙伴","huoban"],["家人","jiaren"],["孩子","haizi"],["婴儿","yinger"],["外婆","waipo"],["爷爷","yeye"],["奶奶","nainai"],["叔叔","shushu"],["阿姨","ayi"],["知己","zhiji"],["开心","kaixin"],["惊喜","jingxi"],["好奇","haoqi"],["勇气","yongqi"],["耐心","naixin"],["温柔","wenrou"],["沉默","chenmo"],["狂欢","kuanghuan"],["思念","sinian"],["回忆","huiyi"],["梦想","mengxiang"],["希望","xiwang"],["秘密","mimi"],["幸运","xingyun"],["孤独","gudu"],["悠闲","youxian"],["忙碌","manglu"],["认真","renzhen"],["潇洒","xiaosa"],["倔强","juejiang"],["害羞","haixiu"],["得意","deyi"],["伤心","shangxin"],["生气","shengqi"],["紧张","jinzhang"],["安心","anxin"],["感动","gandong"],["期待","qidai"],["羡慕","xianmu"],["骄傲","jiaoao"],["牵挂","qiangua"],["情书","qingshu"],["散步","sanbu"],["跑步","paobu"],["游泳","youyong"],["爬山","pashan"],["钓鱼","diaoyu"],["骑行","qixing"],["旅行","lvxing"],["露营","luying"],["拍照","paizhao"],["唱歌","changge"],["跳舞","tiaowu"],["画画","huahua"],["写字","xiezi"],["读书","dushu"],["煮茶","zhucha"],["烘焙","hongbei"],["种花","zhonghua"],["浇花","jiaohua"],["遛狗","liugou"],["下棋","xiaqi"],["拼图","pintu"],["积木","jimu"],["发呆","fadai"],["打盹","dadun"],["赖床","laichuang"],["漱口","shukou"],["洗澡","xizao"],["理发","lifa"],["逛街","guangjie"],["搬家","banjia"],["赏花","shanghua"],["划船","huachuan"],["吹风","chuifeng"],["睡觉","shuijiao"],["醒来","xinglai"],["跳绳","tiaosheng"],["打球","daqiu"],["投篮","toulan"],["滑雪","huaxue"],["滑冰","huabing"],["登山","dengshan"],["远足","yuanzu"],["听歌","tingge"],["弹琴","tanqin"],["绘画","huihua"],["剪纸","jianzhi"],["折纸","zhezhi"],["编织","bianzhi"],["刺绣","cixiu"],["陶艺","taoyi"],["雕刻","diaoke"],["摄影","sheying"],["写生","xiesheng"],["摘菜","zhaicai"],["洗碗","xiwan"],["拖地","tuodi"],["晾衣","liangyi"],["种树","zhongshu"],["喂猫","weimao"],["追剧","zhuiju"],["打牌","dapai"],["野餐","yecan"],["泡澡","paozao"],["养鱼","yangyu"],["图书馆","tushuguan"],["电影院","dianyingyuan"],["咖啡馆","kafeiguan"],["面包店","mianbaodian"],["火车站","huochezhan"],["地铁站","ditiezhan"],["飞机场","feijichang"],["码头","matou"],["灯塔","dengta"],["城堡","chengbao"],["教堂","jiaotang"],["寺庙","simiao"],["博物馆","bowuguan"],["美术馆","meishuguan"],["体育馆","tiyuguan"],["游乐场","youlechang"],["动物园","dongwuyuan"],["植物园","zhiwuyuan"],["菜市场","caishichang"],["夜市","yeshi"],["胡同","hutong"],["天桥","tianqiao"],["隧道","suidao"],["港口","gangkou"],["牧场","muchang"],["村庄","cunzhuang"],["小镇","xiaozhen"],["广场","guangchang"],["高楼","gaolou"],["屋顶","wuding"],["阳台","yangtai"],["厨房","chufang"],["书房","shufang"],["客厅","keting"],["卧室","woshi"],["仓库","cangku"],["车库","cheku"],["花园","huayuan"],["田野","tianye"],["山坡","shanpo"],["石桥","shiqiao"],["小径","xiaojing"],["池塘","chitang"],["岛屿","daoyu"],["峡谷","xiagu"],["悬崖","xuanya"],["冰川","bingchuan"],["温泉","wenquan"],["荒野","huangye"],["树林","shulin"],["极光","jiguang"],["流星","liuxing"],["露水","lushui"],["晨雾","chenwu"],["晚霞","wanxia"],["绿洲","lvzhou"],["冰山","bingshan"],["平原","pingyuan"],["丘陵","qiuling"],["盆地","pendi"],["溶洞","rongdong"],["宇宙","yuzhou"],["星球","xingqiu"],["彗星","huixing"],["春天","chuntian"],["夏天","xiatian"],["秋天","qiutian"],["冬天","dongtian"],["黎明","liming"],["黄昏","huanghun"],["午夜","wuye"],["清晨","qingchen"],["周末","zhoumo"],["假期","jiaqi"],["生日","shengri"],["节日","jieri"],["新年","xinnian"],["童年","tongnian"],["青春","qingchun"],["时光","shiguang"],["瞬间","shunjian"],["永远","yongyuan"],["明天","mingtian"],["昨天","zuotian"],["早晨","zaochen"],["夜晚","yewan"],["季节","jijie"],["红色","hongse"],["蓝色","lanse"],["绿色","lvse"],["黄色","huangse"],["紫色","zise"],["粉色","fense"],["橙色","chengse"],["灰色","huise"],["白色","baise"],["黑色","heise"],["金色","jinse"],["银色","yinse"],["三角","sanjiao"],["方框","fangkuang"],["圆圈","yuanquan"],["螺旋","luoxuan"],["珍珠","zhenzhu"],["琥珀","hupo"],["水晶","shuijing"],["玻璃","boli"],["石头","shitou"],["沙子","shazi"],["棉花","mianhua"],["丝线","sixian"],["绳索","shengsuo"],["铁钉","tieding"],["铜锣","tongluo"],["风铃","fengling"],["铃铛","lingdang"],["沙漏","shalou"],["指南针","zhinanzhen"],["望远镜","wangyuanjing"],["显微镜","xianweijing"],["地图","ditu"],["信封","xinfeng"],["邮票","youpiao"],["明信片","mingxinpian"],["日记","riji"],["相册","xiangce"],["奖杯","jiangbei"],["勋章","xunzhang"],["梦境","mengjing"],["巫师","wushi"],["精灵","jingling"],["巨龙","julong"],["骑士","qishi"],["公主","gongzhu"],["王子","wangzi"],["童话","tonghua"],["宝藏","baozang"],["秘境","mijing"],["迷宫","migong"],["龙珠","longzhu"],["飞船","feichuan"],["火箭","huojian"],["卫星","weixing"],["宇航员","yuhangyuan"],["元素","yuansu"],["分子","fenzi"],["原子","yuanzi"],["磁场","cichang"],["光谱","guangpu"],["实验","shiyan"],["公式","gongshi"],["课本","keben"],["毕业","biye"],["考试","kaoshi"],["旋律","xuanlv"],["节奏","jiezou"],["音符","yinfu"],["乐章","yuezhang"],["画笔","huabi"],["颜料","yanliao"],["画布","huabu"],["雕塑","diaosu"],["书法","shufa"],["印章","yinzhang"],["吉他","jita"],["口琴","kouqin"],["钢琴","gangqin"],["小提琴","xiaotiqin"],["笛子","dizi"],["风筝","fengzheng"],["篮球","lanqiu"],["足球","zuqiu"],["羽毛球","yumaoqiu"],["乒乓球","pingpangqiu"],["帐篷","zhangpeng"],["睡袋","shuidai"],["魔方","mofang"],["陀螺","tuoluo"],["棋子","qizi"],["棋盘","qipan"],["扑克","puke"],["麻将","majiang"],["骰子","shaizi"],["灯谜","dengmi"],["鞭炮","bianpao"],["灯笼","denglong"],["烟花","yanhua"],["红包","hongbao"],["礼盒","lihe"],["贺卡","heka"],["旗帜","qizhi"],["地毯","ditan"]],"en":["able","acorn","actor","adult","alarm","album","alert","alien","alley","almond","amber","anchor","angel","angle","animal","ankle","answer","apple","april","apron","arch","arena","argue","armor","army","arrow","artist","aspen","atom","attic","august","aunt","author","autumn","avenue","awake","award","axis","azure","badge","bagel","baker","balance","balcony","ballad","balloon","bamboo","banana","bandit","banjo","banner","barley","barrel","basket","beacon","beaver","beetle","bell","belt","bench","berry","bicycle","binary","birch","bird","biscuit","bishop","bison","blanket","blaze","blimp","blink","bloom","blossom","blue","blunt","blush","board","boat","bobcat","bonnet","bonus","book","boost","booth","border","bottle","bounce","bowl","brain","branch","brave","bread","breeze","brick","bridge","bright","bronze","brook","broom","brother","brown","brush","bubble","bucket","buckle","budget","buffalo","bugle","bulb","bumper","bunch","bundle","bunny","burrow","butter","button","buyer","cabin","cable","cactus","camel","camera","canal","candle","candy","canoe","canvas","canyon","cape","carbon","cargo","carpet","carrot","castle","cattle","cave","cedar","celery","cement","census","chair","chalk","chamber","chapel","charm","chart","cheese","cherry","chess","chest","chicken","chief","child","chime","chip","choice","chorus","cider","cinema","circle","circus","citizen","city","claim","clamp","clasp","claw","clay","clever","cliff","climb","clinic","cloak","clock","cloth","cloud","clover","clown","coach","coast","cocoa","coffee","coin","collage","colony","color","column","comet","comic","compass","cone","copper","coral","cork","corner","costume","cottage","cotton","couch","council","country","couple","courage","course","cousin","cover","cozy","crab","cradle","craft","crane","crank","crate","crayon","cream","creek","crest","crew","cricket","crimson","crisp","crop","cross","crow","crowd","crown","cruise","crumb","crystal","cube","cuckoo","cupcake","curl","current","curve","cushion","custom","cycle","cymbal","daisy","danger","dart","dash","data","dawn","debate","decade","deck","deer","degree","delta","denim","dentist","depth","desert","design","desk","detail","device","diagram","dial","diamond","diary","dice","diesel","diet","digital","dimple","dingo","dinner","diploma","dish","ditch","dive","dock","doctor","dodge","dollar","dolphin","domain","dome","donkey","donut","door","dough","dove","dozen","draft","dragon","drama","dream","dress","drift","drill","drink","drive","drizzle","drone","drum","duck","dune","dusk","dust","duty","dwell","eagle","earl","earth","easel","echo","edge","eight","elbow","elder","electric","elegant","element","elephant","elevator","elf","elixir","email","ember","emerald","emperor","empire","employ","energy","engine","enlist","envelope","equal","erase","errand","escape","essay","estate","ether","ethics","evening","event","exact","exam","excel","exit","expand","expert","explore","export","express","extra","eyebrow","fabric","facade","factory","falcon","family","fancy","farm","fashion","fasten","father","fathom","favor","feather","fellow","fence","ferry","fetch","fever","fiber","fiction","field","figure","filter","final","finch","finger","finish","firefly","fish","fist","fitness","flame","flash","flavor","fleet","flight","float","flock","floor","flour","flower","fluent","flute","foam","focus","folder","forest","forge","fork","fortune","forum","fossil","foster","fountain","fox","frame","fresh","friend","fringe","frog","front","frost","frozen","fruit","fuel","funny","furnace","future","gadget","galaxy","gallery","garden","garlic","gather","gauge","gaze","gear","gecko","gentle","giant","gift","ginger","giraffe","glacier","glance","glass","glide","globe","glove","glow","glue","goal","goat","gold","gong","goose","gorge","gospel","govern","grace","grain","grand","granite","grape","graph","grasp","grass","gravel","gravity","graze","green","greet","grid","grill","grind","grip","grocery","groom","ground","group","grove","grow","guard","guest","guide","guitar","gulf","gust","gutter","habit","hammer","hamster","handle","harbor","harmony","harp","harvest","hatch","hawk","hazel","heart","heather","heavy","hedge","heel","height","helmet","herb","herd","hero","hidden","hike","hill","hinge","hint","hippo","history","hobby","hockey","hollow","honey","honor","hood","hoof","hook","hope","horizon","horn","horse","hostel","hotel","hour","house","hover","humble","humor","hunter","hurdle","hurry","husky","hybrid","hymn","iceberg","icicle","icon","igloo","image","impact","import","income","index","indoor","infant","inform","ink","inner","insect","inside","invent","invite","iron","island","ivory","jacket","jade","jaguar","jasmine","jazz","jelly","jersey","jewel","jigsaw","jingle","joker","journal","journey","judge","juice","jumbo","jungle","junior","juniper","jury","justice","kayak","kernel","kettle","keyboard","kiosk","kite","kitten","kiwi","knight","knob","knot","koala","label","labor","ladder","lagoon","lake","lamb","lamp","lantern","laptop","laser","latch","laugh","laundry","lava","lawn","lawyer","layer","lazy","leader","leaf","league","leather","lecture","ledge","left","legend","lemon","length","lens","leopard","lesson","letter","lettuce","level","liberty","library","license","life","light","lilac","lily","lime","limit","linen","lion","liquid","listen","liter","little","lively","lizard","llama","lobby","lobster","local","lock","locust","lodge","loft","logic","lonely","loop","lotus","lounge","lovely","loyal","lucky","luggage","lumber","lunar","lunch","lung","lynx","machine","magic","magnet","maid","mail","major","mammal","mango","manner","mansion","mantle","maple","marble","margin","marine","market","maroon","marsh","mask","mason","master","match","matrix","matter","maximum","meadow","meal","measure","medal","media","medicine","medium","melon","melt","member","memory","menu","mercy","mermaid","message","metal","meteor","meter","method","middle","midnight","mild","mile","milk","mill","mimic","mind","mineral","minor","mint","minute","mirror","mist","mitten","moat","mobile","modern","modest","module","moment","monarch","money","monkey","month","moon","moose","moped","moral","morning","mosaic","moss","motel","mother","motion","motor","mound","mountain","mouse","mouth","movie","muffin","mule","muscle","museum","mushroom","music","mustang","mustard","napkin","narrow","nation","native","nature","necklace","nectar","needle","neighbor","nephew","nerve","nest","network","news","nickel","niece","night","ninja","noble","noise","nomad","noon","normal","north","nose","note","notice","novel","number","nurse","nylon","oasis","object","observe","ocean","octopus","office","olive","omelet","onion","online","opera","opinion","option","orange","orbit","orchard","orchid","order","organ","orient","orphan","ostrich","otter","ounce","outfit","outline","output","oval","oven","owl","owner","oxygen","oyster","ozone","pacific","package","paddle","page","paint","palace","palm","pancake","panda","panel","panic","pants","paper","parade","parcel","parent","parrot","parsley","party","passage","pastel","pastry","patch","patent","path","pattern","pavement","payment","peace","peach","peacock","peak","peanut","pear","pearl","pebble","pedal","pelican","pencil","penguin","people","pepper","percent","perfect","perfume","period","person","petal","phantom","phase","phone","photo","piano","picnic","picture","piece","pigeon","pigment","pilgrim","pillar","pilot","pinch","pine","pink","pioneer","pistol","pixel","pizza","place","plain","plane","planet","plank","plant","plastic","plate","platform","platinum","pleasant","pledge","plenty","plumber","plume","plunge","pocket","poem","point","polar","police","polish","polite","pollen","pond","pony","poodle","pool","poppy","popular","porch","portal","portion","portrait","poster","potato","pottery","pouch","pound","powder","power","prairie","praise","prawn","prepare","present","press","pretty","prevent","price","pride","priest","primary","prince","print","prison","private","prize","problem","process","produce","profit","program","progress","project","promise","prompt","proof","proper","protect","proud","prove","provide","prune","public","pudding","puddle","puffin","pulse","pumpkin","punch","pupil","puppy","purple","purpose","purse","puzzle","pyramid","quail","quake","quality","quartz","queen","quest","question","quick","quiet","quilt","quill","quiver","quota","quote","rabbit","raccoon","radar","radio","radish","raft","rail","rain","rainbow","raisin","rally","ramp","ranch","range","rapid","raven","reach","react","reader","reason","recall","receive","recipe","record","recover","reduce","reed","reef","reflect","refresh","region","regret","regular","reject","relate","relax","relay","release","relief","remain","remark","remedy","remind","remote","remove","render","renew","repair","repeat","replace","reply","report","request","rescue","research","reserve","resist","resolve","resort","resource","respect","respond","result","retail","retire","retreat","return","reveal","review","reward","rhythm","ribbon","rice","ridge","rifle","rigid","ring","rinse","ripple","ritual","river","road","roast","robe","robin","robot","rock","rocket","role","roof","rook","room","root","rope","rose","rotate","rough","round","route","routine","royal","rubber","ruby","rug","ruler","runner","rural","rust","saddle","saffron","sage","sail","salad","salmon","salon","salt","sample","sand","sandal","sandwich","sapphire","satin","sauce","sausage","savanna","scarf","scarlet","scatter","scene","scent","school","science","scissors","scooter","scout","screen","scroll","sculpt","seal","season","seat","second","secret","section","secure","seed","select","sense","sentence","separate","sequence","serene","series","serious","servant","serve","session","settle","seven","shade","shadow","shake","shallow","shape","share","shark","sharp","shave","shawl","sheep","sheet","shelf","shell","shelter","shepherd","shield","shift","shine","ship","shirt","shock","shoe","shore","short","shovel","shower","shrimp","shrine","shuffle","sibling","sickle","sight","signal","silent","silk","silver","simple","sincere","single","siren","sister","site","skate","sketch","skill","skirt","skull","slate","sled","sleep","sleeve","slice","slide","slight","slim","slipper","slope","smart","smile","smoke","smooth","snack","snail","snake","snap","sneak","snow","soap","soccer","social","sock","soda","sofa","solar","soldier","solid","solve","song","sorry","sound","soup","source","south","space","spade","spark","sparrow","speak","spear","special","speech","speed","spell","sphere","spice","spider","spike","spinach","spirit","splash","split","spoke","sponge","spoon","sport","spread","spring","sprinkle","sprout","spruce","square","squash","squid","squirrel","stable","stadium","staff","stage","stair","stamp","stand","staple","star","starch","station","statue","steady","steak","steam","steel","steep","steer","stem","stereo","stick","sting","stitch","stock","stone","stool","store","storm","story","stove","straight","strand","strange","straw","stream","street","strength","stretch","strike","string","stripe","strong","struggle","study","stuff","style","subject","subtle","subway","success","sudden","sugar","suggest","suit","summer","summit","sunny","sunset","supply","support","suppose","supreme","surface","surprise","survey","survive","swamp","swan","sweater","sweep","sweet","swift","swing","switch","sword","syrup","table","tablet","tackle","tactic","tailor","talent","tangerine","tank","tape","target","taste","tavern","teacher","teapot","temper","temple","tempo","tenant","tender","tennis","tent","terrace","text","texture","theater","theme","theory","thief","thorn","thread","thrill","throat","throne","thumb","thunder","ticket","tide","tiger","tile","timber","timid","tissue","title","toast","today","tomato","tomorrow","tongue","tonight","tooth","topaz","topic","torch","tornado","tortoise","total","touch","tough","tourist","towel","tower","town","trace","track","tractor","traffic","trail","train","transfer","travel","treasure","treat","tree","trek","trench","trend","trial","triangle","tribe","trick","trigger","trophy","tropic","trouble","truck","trumpet","trunk","trust","truth","tube","tulip","tumble","tuna","tunnel","turban","turkey","turtle","tusk","tutor","tuxedo","twelve","twilight","twist","umbrella","uncle","uniform","union","unique","unite","universe","update","upper","urban","useful","usher","utensil","utility","vacation","valley","value","vanilla","vanish","vapor","vase","vault","vector","vegetable","vehicle","velvet","vendor","venture","venue","verify","verse","version","vessel","veteran","victory","video","villa","village","vine","vinegar","vintage","violet","violin","viper","virtue","vision","visual","vivid","vocal","voice","volcano","volume","voyage","vulture","waffle","wagon","waist","wallet","walnut","walrus","wander","warm","wasp","watch","water","wave","wealth","weapon","weather","weave","wedding","wedge","week","welcome","west","whale","wharf","wheat","wheel","whisper","whistle","white","widget","width","willow","window","wing","wink","winner","winter","wire","wisdom","witness","wolf","wonder","wood","wool","word","world","worm","worry","wound","wrench","wrist","yacht","yard","yarn","yawn","year","yeast","yellow","yesterday","yield","yoga","yogurt","young","youth","zebra","zenith","zesty","zigzag","zipper","zone","zoom"],"faker":{"provinces":[{"code":"1101","name":"北京市","cities":[{"code":"1101","name":"北京市"}]},{"code":"1201","name":"天津市","cities":[{"code":"1201","name":"天津市"}]},{"code":"1301","name":"河北省","cities":[{"code":"1301","name":"石家庄市"},{"code":"1302","name":"唐山市"},{"code":"1303","name":"秦皇岛市"},{"code":"1304","name":"邯郸市"},{"code":"1306","name":"保定市"},{"code":"1309","name":"沧州市"},{"code":"1310","name":"廊坊市"}]},{"code":"1401","name":"山西省","cities":[{"code":"1401","name":"太原市"},{"code":"1402","name":"大同市"},{"code":"1403","name":"阳泉市"},{"code":"1404","name":"长治市"},{"code":"1407","name":"晋中市"}]},{"code":"1501","name":"内蒙古自治区","cities":[{"code":"1501","name":"呼和浩特市"},{"code":"1502","name":"包头市"},{"code":"1503","name":"乌海市"},{"code":"1504","name":"赤峰市"},{"code":"1506","name":"鄂尔多斯市"}]},{"code":"2101","name":"辽宁省","cities":[{"code":"2101","name":"沈阳市"},{"code":"2102","name":"大连市"},{"code":"2103","name":"鞍山市"},{"code":"2104","name":"抚顺市"},{"code":"2106","name":"丹东市"}]},{"code":"2201","name":"吉林省","cities":[{"code":"2201","name":"长春市"},{"code":"2202","name":"吉林市"},{"code":"2203","name":"四平市"},{"code":"2205","name":"通化市"},{"code":"2207","name":"松原市"}]},{"code":"2301","name":"黑龙江省","cities":[{"code":"2301","name":"哈尔滨市"},{"code":"2302","name":"齐齐哈尔市"},{"code":"2303","name":"牡丹江市"},{"code":"2306","name":"大庆市"},{"code":"2308","name":"佳木斯市"}]},{"code":"3101","name":"上海市","cities":[{"code":"3101","name":"上海市"}]},{"code":"3201","name":"江苏省","cities":[{"code":"3201","name":"南京市"},{"code":"3202","name":"无锡市"},{"code":"3203","name":"徐州市"},{"code":"3204","name":"常州市"},{"code":"3205","name":"苏州市"},{"code":"3206","name":"南通市"},{"code":"3210","name":"扬州市"}]},{"code":"3301","name":"浙江省","cities":[{"code":"3301","name":"杭州市"},{"code":"3302","name":"宁波市"},{"code":"3303","name":"温州市"},{"code":"3304","name":"嘉兴市"},{"code":"3306","name":"绍兴市"},{"code":"3307","name":"金华市"},{"code":"3310","name":"台州市"}]},{"code":"3401","name":"安徽省","cities":[{"code":"3401","name":"合肥市"},{"code":"3402","name":"芜湖市"},{"code":"3403","name":"蚌埠市"},{"code":"3404","name":"淮南市"},{"code":"3408","name":"安庆市"}]},{"code":"3501","name":"福建省","cities":[{"code":"3501","name":"福州市"},{"code":"3502","name":"厦门市"},{"code":"3503","name":"莆田市"},{"code":"3505","name":"泉州市"},{"code":"3506","name":"漳州市"},{"code":"3508","name":"龙岩市"}]},{"code":"3601","name":"江西省","cities":[{"code":"3601","name":"南昌市"},{"code":"3602","name":"景德镇市"},{"code":"3604","name":"九江市"},{"code":"3607","name":"赣州市"},{"code":"3608","name":"吉安市"}]},{"code":"3701","name":"山东省","cities":[{"code":"3701","name":"济南市"},{"code":"3702","name":"青岛市"},{"code":"3703","name":"淄博市"},{"code":"3706","name":"烟台市"},{"code":"3707","name":"潍坊市"},{"code":"3713","name":"临沂市"}]},{"code":"4101","name":"河南省","cities":[{"code":"4101","name":"郑州市"},{"code":"4102","name":"开封市"},{"code":"4103","name":"洛阳市"},{"code":"4107","name":"新乡市"},{"code":"4113","name":"南阳市"}]},{"code":"4201","name":"湖北省","cities":[{"code":"4201","name":"武汉市"},{"code":"4202","name":"黄石市"},{"code":"4205","name":"宜昌市"},{"code":"4206","name":"襄阳市"},{"code":"4210","name":"荆州市"}]},{"code":"4301","name":"湖南省","cities":[{"code":"4301","name":"长沙市"},{"code":"4302","name":"株洲市"},{"code":"4303","name":"湘潭市"},{"code":"4304","name":"衡阳市"},{"code":"4306","name":"岳阳市"}]},{"code":"4401","name":"广东省","cities":[{"code":"4401","name":"广州市"},{"code":"4402","name":"韶关市"},{"code":"4403","name":"深圳市"},{"code":"4404","name":"珠海市"},{"code":"4406","name":"佛山市"},{"code":"4419","name":"东莞市"},{"code":"4420","name":"中山市"}]},{"code":"4501","name":"广西壮族自治区","cities":[{"code":"4501","name":"南宁市"},{"code":"4502","name":"柳州市"},{"code":"4503","name":"桂林市"},{"code":"4505","name":"北海市"}]},{"code":"4601","name":"海南省","cities":[{"code":"4601","name":"海口市"},{"code":"4602","name":"三亚市"}]},{"code":"5001","name":"重庆市","cities":[{"code":"5001","name":"重庆市"}]},{"code":"5101","name":"四川省","cities":[{"code":"5101","name":"成都市"},{"code":"5103","name":"自贡市"},{"code":"5105","name":"泸州市"},{"code":"5106","name":"德阳市"},{"code":"5107","name":"绵阳市"}]},{"code":"5201","name":"贵州省","cities":[{"code":"5201","name":"贵阳市"},{"code":"5202","name":"六盘水市"},{"code":"5203","name":"遵义市"},{"code":"5204","name":"安顺市"}]},{"code":"5301","name":"云南省","cities":[{"code":"5301","name":"昆明市"},{"code":"5303","name":"曲靖市"},{"code":"5304","name":"玉溪市"},{"code":"5329","name":"大理白族自治州"}]},{"code":"5401","name":"西藏自治区","cities":[{"code":"5401","name":"拉萨市"},{"code":"5402","name":"日喀则市"}]},{"code":"6101","name":"陕西省","cities":[{"code":"6101","name":"西安市"},{"code":"6103","name":"宝鸡市"},{"code":"6104","name":"咸阳市"},{"code":"6105","name":"渭南市"}]},{"code":"6201","name":"甘肃省","cities":[{"code":"6201","name":"兰州市"},{"code":"6202","name":"嘉峪关市"},{"code":"6203","name":"金昌市"},{"code":"6205","name":"天水市"}]},{"code":"6301","name":"青海省","cities":[{"code":"6301","name":"西宁市"},{"code":"6302","name":"海东市"}]},{"code":"6401","name":"宁夏回族自治区","cities":[{"code":"6401","name":"银川市"},{"code":"6402","name":"石嘴山市"},{"code":"6403","name":"吴忠市"}]},{"code":"6501","name":"新疆维吾尔自治区","cities":[{"code":"6501","name":"乌鲁木齐市"},{"code":"6502","name":"克拉玛依市"},{"code":"6504","name":"吐鲁番市"},{"code":"6505","name":"哈密市"}]},{"code":"7101","name":"台湾省","cities":[{"code":"7101","name":"台北市"},{"code":"7102","name":"高雄市"}]},{"code":"8101","name":"香港特别行政区","cities":[{"code":"8101","name":"香港"}]},{"code":"8201","name":"澳门特别行政区","cities":[{"code":"8201","name":"澳门"}]}],"mobilePrefixes":["134","135","136","137","138","139","147","148","150","151","152","157","158","159","172","178","182","183","184","187","188","195","197","198"],"unicomPrefixes":["130","131","132","145","146","155","156","166","167","171","175","176","185","186","196"],"telecomPrefixes":["133","149","153","173","174","177","180","181","189","190","191","193","199"],"roadNames":["人民路","解放路","中山路","建设路","和平路","新华路","文化路","胜利路","长江路","黄河路","北京路","南京路","淮海路","学院路","科技路","创业路","光明路","幸福路","青年路","朝阳路","望江路","湖滨路","滨江大道","科技大道","花园路","迎宾路","振兴路","工业路","航空路","天河路","复兴路","春熙路"],"maleFirstNames":["James","John","Robert","Michael","William","David","Richard","Joseph","Thomas","Charles","Christopher","Daniel","Matthew","Anthony","Donald","Mark","Paul","Steven","Andrew","Kenneth","Joshua","Kevin","Brian","George","Edward","Ronald","Timothy","Jason","Jeffrey","Ryan","Jacob","Gary","Nicholas","Eric","Jonathan","Stephen","Larry","Justin","Scott","Brandon","Benjamin","Samuel","Gregory","Alexander","Patrick","Frank","Raymond","Jack","Dennis","Jerry","Tyler","Aaron","Adam","Nathan"],"femaleFirstNames":["Mary","Patricia","Jennifer","Linda","Elizabeth","Barbara","Susan","Jessica","Sarah","Karen","Nancy","Lisa","Betty","Margaret","Sandra","Ashley","Kimberly","Emily","Donna","Michelle","Carol","Amanda","Dorothy","Melissa","Deborah","Stephanie","Rebecca","Sharon","Laura","Cynthia","Kathleen","Amy","Angela","Shirley","Anna","Brenda","Pamela","Emma","Nicole","Helen","Samantha","Katherine","Christine","Debra","Rachel","Carolyn","Janet","Catherine","Maria","Heather","Diane","Olivia"],"lastNames":["Smith","Johnson","Williams","Brown","Jones","Garcia","Miller","Davis","Rodriguez","Martinez","Hernandez","Lopez","Gonzalez","Wilson","Anderson","Thomas","Taylor","Moore","Jackson","Martin","Lee","Perez","Thompson","White","Harris","Sanchez","Clark","Ramirez","Lewis","Robinson","Walker","Young","Allen","King","Wright","Scott","Torres","Nguyen","Hill","Flores","Green","Adams","Nelson","Baker","Hall","Rivera","Campbell","Mitchell","Carter","Roberts","Turner","Phillips","Evans","Collins"],"companyLeads":["Nova","Vertex","Lumen","Orbit","Pinnacle","Cobalt","Aether","Zenith","Quanta","Helix","Aurora","Cascade","Meridian","Solstice","Cypher","Beacon","Summit","Vantage","Delta","Onyx","Titan","Nimbus","Atlas"],"companyTails":["Tech","Systems","Labs","Digital","Dynamics","Networks","Solutions","Software","Analytics","Robotics","Studios","Interactive","Data"],"companySuffixes":["Inc.","LLC","Ltd.","Group","Corp.","Holdings"]}};
const ZH_PAIRS = GENERATOR_DATA.zh;
const EN_WORDS = GENERATOR_DATA.en;
const FAKER = GENERATOR_DATA.faker;

function randomInt(min, max) { return crypto.randomInt(min, max + 1); }
function pick(list) { return list[randomInt(0, list.length - 1)]; }
function digits(count) { let out = ''; for (let i = 0; i < count; i += 1) out += randomInt(0, 9); return out; }
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function toInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : fallback;
}

// MARK: - 随机字符表（短 ID）

const ID_ALPHABET = {
  base62: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  base36: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  readable: '23456789ABCDEFGHJKMNPQRSTUVWXYZ',
  nanoID: '_-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
};

// MARK: - Faker 数据类别与选项

const FAKER_KINDS = [
  { id: 'idCard', title: '身份证', label: '身份证号（校验位正确）', note: '校验位按 GB 11643 计算，号码不指向真实个人', supportsGender: true },
  { id: 'phone', title: '手机号', label: '手机号', note: '使用真实号段，号码为随机分配，不指向真实用户', supportsCarrier: true },
  { id: 'address', title: '地址', label: '地址', note: '真实省市 + 随机路名门牌', supportsGender: false },
  { id: 'englishName', title: '英文名', label: '英文名', note: '常见英文姓名随机组合', supportsGender: true },
  { id: 'email', title: '邮箱', label: '邮箱', note: '由随机姓名拼出的邮箱账号', supportsGender: true },
  { id: 'company', title: '公司名', label: '公司名', note: '英文公司名随机组合', supportsGender: false },
  { id: 'name', title: '中文姓名', label: '中文姓名', note: '常见中文姓氏 + 名字随机组合', supportsGender: false }
];
const FAKER_KIND_IDS = FAKER_KINDS.map((item) => item.id);
const FAKER_GENDERS = [{ id: 'any', title: '随机' }, { id: 'male', title: '男' }, { id: 'female', title: '女' }];
const PHONE_CARRIERS = [
  { id: 'any', title: '随机' }, { id: 'mobile', title: '移动' }, { id: 'unicom', title: '联通' },
  { id: 'telecom', title: '电信' }, { id: 'broadnet', title: '广电' }
];

const CN_SURNAMES = '王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤'.split('');
const CN_GIVEN_NAMES = '伟芳娜秀英敏静丽强磊军洋勇艳杰娟涛明超霞平刚桂玉兰萍鹏华建国志海燕文博子涵晨曦雨轩语桐浩然梓萱思远嘉怡一诺'.split('');

function chooseGender(gender) {
  if (gender === 'male') return true;
  if (gender === 'female') return false;
  return randomInt(0, 1) === 1;
}

const ID_CARD_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const ID_CARD_CODES = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];

function idCardCheckDigit(body17) {
  let sum = 0;
  for (let i = 0; i < 17; i += 1) {
    const digit = Number(body17[i]);
    if (!Number.isFinite(digit)) return '0';
    sum += digit * ID_CARD_WEIGHTS[i];
  }
  return ID_CARD_CODES[sum % 11];
}

function validBirth(text, offset, length) {
  const segment = text.slice(offset, offset + length);
  if (segment.length !== length || !/^\d+$/.test(segment)) return false;
  const yearText = length === 8 ? segment.slice(0, 4) : `19${segment.slice(0, 2)}`;
  const monthText = length === 8 ? segment.slice(4, 6) : segment.slice(2, 4);
  const dayText = segment.slice(-2);
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (!(month >= 1 && month <= 12) || !(day >= 1 && day <= 31)) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function validateIDCard(raw) {
  const text = String(raw ?? '').trim().toUpperCase();
  if (text.length === 15) {
    if (!/^\d{15}$/.test(text)) return false;
    return validBirth(text, 6, 6);
  }
  if (text.length !== 18) return false;
  const body = text.slice(0, 17);
  if (!/^\d{17}$/.test(body)) return false;
  if (!validBirth(text, 6, 8)) return false;
  return text[17] === idCardCheckDigit(body);
}

function fakerIdCard(gender) {
  const province = pick(FAKER.provinces);
  const city = pick(province.cities);
  const region = `${city.code}${String(randomInt(1, 99)).padStart(2, '0')}`;
  const start = Date.UTC(1960, 0, 1);
  const end = Date.UTC(2005, 11, 31);
  const birthday = new Date(start + randomInt(0, end - start));
  const year = birthday.getUTCFullYear();
  const month = String(birthday.getUTCMonth() + 1).padStart(2, '0');
  const day = String(birthday.getUTCDate()).padStart(2, '0');
  const birth = `${year}${month}${day}`;
  const isMale = chooseGender(gender);
  let sequence = randomInt(1, 499) * 2 + (isMale ? -1 : 0);
  sequence = Math.max(1, Math.min(999, sequence));
  const body = `${region}${birth}${String(sequence).padStart(3, '0')}`;
  const value = body + idCardCheckDigit(body);
  const now = new Date();
  let age = now.getUTCFullYear() - year;
  if (now.getUTCMonth() + 1 < Number(month) || (now.getUTCMonth() + 1 === Number(month) && now.getUTCDate() < Number(day))) age -= 1;
  age = Math.max(0, age);
  return {
    id: value, value,
    detail: `${province.name}${city.name} · ${isMale ? '男' : '女'} · ${age} 岁`
  };
}

function fakerPhone(carrier) {
  const pools = {
    mobile: { 移动: FAKER.mobilePrefixes },
    unicom: { 联通: FAKER.unicomPrefixes },
    telecom: { 电信: FAKER.telecomPrefixes },
    broadnet: { 广电: ['192'] }
  };
  let pool;
  if (carrier && carrier !== 'any' && pools[carrier]) pool = pools[carrier];
  else pool = {
    移动: FAKER.mobilePrefixes, 联通: FAKER.unicomPrefixes,
    电信: FAKER.telecomPrefixes, 广电: ['192']
  };
  const names = Object.keys(pool);
  const name = pick(names);
  const prefix = pick(pool[name]);
  let tail = digits(8);
  for (let attempt = 0; attempt < 24 && !phoneTailSafe(tail); attempt += 1) tail = digits(8);
  const value = prefix + tail;
  return { id: value, value, detail: `中国${name}` };
}

function phoneTailSafe(tail) {
  if (!/^\d{8}$/.test(tail)) return false;
  if (/(\d)\1{3}/.test(tail)) return false;
  let up = 1;
  let down = 1;
  for (let i = 1; i < tail.length; i += 1) {
    const prev = tail.charCodeAt(i - 1);
    const cur = tail.charCodeAt(i);
    up = cur === prev + 1 ? up + 1 : 1;
    down = cur === prev - 1 ? down + 1 : 1;
    if (up >= 4 || down >= 4) return false;
  }
  return true;
}

function fakerAddress() {
  const province = pick(FAKER.provinces);
  const city = pick(province.cities);
  const road = pick(FAKER.roadNames);
  const number = randomInt(1, 999);
  let text = `${province.name}${city.name}${road}${number}号`;
  if (randomInt(0, 1) === 1) {
    const building = randomInt(1, 30);
    const room = randomInt(101, 2599);
    text += ` ${building}栋${room}室`;
  }
  return { id: text, value: text, detail: `${city.code} · ${province.name}` };
}

function fakerEnglishName(gender) {
  const isMale = chooseGender(gender);
  const first = pick(isMale ? FAKER.maleFirstNames : FAKER.femaleFirstNames);
  const last = pick(FAKER.lastNames);
  const value = `${first} ${last}`;
  return { id: value, value, detail: isMale ? '男名' : '女名' };
}

const ENGLISH_NAME_DOMAINS = ['example.com', 'example.net', 'test.com', 'mail.example.com', 'demo.org'];
function fakerEmail(gender) {
  const name = fakerEnglishName(gender).value.toLowerCase().replace(/ /g, '');
  const domain = pick(ENGLISH_NAME_DOMAINS);
  const separator = pick(['', '.', '_', '-']);
  const suffix = randomInt(0, 1) === 1 ? String(randomInt(1, 99)) : '';
  const value = `${name}${separator}${suffix}@${domain}`.replace(/@@/g, '@');
  return { id: value, value, detail: '示例域名' };
}

function fakerCompany() {
  const value = `${pick(FAKER.companyLeads)} ${pick(FAKER.companyTails)} ${pick(FAKER.companySuffixes)}`;
  return { id: value, value, detail: '随机组合' };
}

function fakerChineseName() {
  const value = pick(CN_SURNAMES) + pick(CN_GIVEN_NAMES) + (randomInt(0, 9) < 3 ? pick(CN_GIVEN_NAMES) : '');
  return { id: value, value, detail: '中文姓名' };
}

function fakerKindMeta(kind) {
  return FAKER_KINDS.find((item) => item.id === kind);
}

function faker(kind, gender = 'any', carrier = 'any') {
  switch (kind) {
    case 'idCard': return fakerIdCard(gender);
    case 'phone': return fakerPhone(carrier);
    case 'address': return fakerAddress();
    case 'englishName': return fakerEnglishName(gender);
    case 'email': return fakerEmail(gender);
    case 'company': return fakerCompany();
    case 'name': return fakerChineseName();
    default: throw new Error('不认识这种生成类型');
  }
}

// MARK: - UUID

const UUID_NAMESPACES = {
  dns: '6ba7b810-9dad-11d1-80b4-00c04fd430c8',
  url: '6ba7b811-9dad-11d1-80b4-00c04fd430c8',
  oid: '6ba7b812-9dad-11d1-80b4-00c04fd430c8',
  x500: '6ba7b814-9dad-11d1-80b4-00c04fd430c8'
};
const UUID_NAMESPACE_LABELS = [
  { id: 'dns', title: 'DNS', uuid: UUID_NAMESPACES.dns, note: '域名（example.com）' },
  { id: 'url', title: 'URL', uuid: UUID_NAMESPACES.url, note: '网址（https://example.com/）' },
  { id: 'oid', title: 'OID', uuid: UUID_NAMESPACES.oid, note: '对象标识符' },
  { id: 'x500', title: 'X.500', uuid: UUID_NAMESPACES.x500, note: 'X.500 专有名称' }
];
const UUID_VERSION_NOTES = {
  v1: '时间 + MAC：能看出生成时刻和网卡，但会泄露机器信息',
  v3: 'MD5 名字散列：同一个名字永远得到同一个 UUID，不可逆',
  v4: '纯随机：最常用，122 位随机数',
  v5: 'SHA-1 名字散列：和 v3 一个思路，散列更强',
  v6: 'v1 的重新排列：把时间放前面，能按时间排序了',
  v7: 'Unix 毫秒 + 随机：现代首选，天然有序（数据库主键友好）'
};
const UUID_NAMESPACE_ALIASES = {
  dns: 'dns', 'dns（标准）': 'dns', '域名': 'dns',
  url: 'url', '网址': 'url',
  oid: 'oid', '对象标识符': 'oid',
  x500: 'x500', 'x.500': 'x500', '专有名称': 'x500'
};

function uuidErrorEmpty() { return new Error('先把 UUID 贴进来'); }
function uuidBytesFromText(input) {
  let raw = String(input ?? '').trim();
  if (!raw) throw uuidErrorEmpty();
  if (/^urn:uuid:/i.test(raw)) raw = raw.slice(9);
  raw = raw.replace(/[{}]/g, '').trim();
  const compact = raw.replace(/-/g, ''.replace(/-/g, ''));
  const hex = raw.replace(/-/g, '').replace(/\s+/g, '');
  if (hex.length !== 32) throw new Error(`长度不对：去掉分隔符后应该是 32 个十六进制字符，现在是 ${hex.length} 个`);
  if (!/^[0-9a-fA-F]+$/.test(hex)) {
    for (let i = 0; i < hex.length; i += 2) {
      const pair = hex.slice(i, i + 2);
      if (!/^[0-9a-fA-F]{2}$/.test(pair)) throw new Error(`"${pair}" 不是十六进制字符（只认 0-9 a-f）`);
    }
  }
  const bytes = Buffer.from(hex, 'hex');
  return bytes;
}

function canonicalUuid(bytes) {
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function normaliseUuid(value) {
  let text = String(value ?? '').trim();
  if (!text) throw new Error('先把 UUID 贴进来');
  if (/^urn:uuid:/i.test(text)) text = text.slice(9);
  text = text.replace(/[{}]/g, '').trim();
  const hex = text.replace(/-/g, '');
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw new Error('命名空间 UUID 不正确');
  return canonicalUuid(Buffer.from(hex, 'hex'));
}

function resolveNamespace(value) {
  const text = String(value ?? '').trim();
  if (!text) return UUID_NAMESPACES.dns;
  const lower = text.toLowerCase();
  if (UUID_NAMESPACES[lower]) return UUID_NAMESPACES[lower];
  if (UUID_NAMESPACE_ALIASES[lower]) return UUID_NAMESPACES[UUID_NAMESPACE_ALIASES[lower]];
  try { return normaliseUuid(text); } catch { throw new Error('命名空间 UUID 不正确'); }
}

function uuidLocalMac() {
  let interfaces;
  try { interfaces = os.networkInterfaces(); } catch { return null; }
  for (const list of Object.values(interfaces || {})) {
    for (const item of list || []) {
      if (!item || item.internal || !item.mac) continue;
      const mac = String(item.mac);
      if (mac === '00:00:00:00:00:00' || mac.startsWith('02:00:00')) continue;
      if (!/^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/.test(mac)) continue;
      return mac.split(':').map((part) => parseInt(part, 16));
    }
  }
  return null;
}

const V1_CLOCK = {
  lastWall: 0n,
  lastTimestamp: 0n,
  clockSequence: randomInt(0, 0x3fff),
  randomNode: null
};
function v1RandomNode() {
  if (!V1_CLOCK.randomNode) {
    const node = crypto.randomBytes(6);
    node[0] |= 0x01;
    V1_CLOCK.randomNode = node;
  }
  return V1_CLOCK.randomNode;
}
function v1WallTimestamp() {
  return BigInt(Date.now()) * 10000n + 116444736000000000n;
}
function v1Compose(timestamp, clockSequence, node, version) {
  const buffer = Buffer.alloc(16);
  const timeLow = Number(timestamp & 0xffffffffn);
  const timeMid = Number((timestamp >> 32n) & 0xffffn);
  const timeHigh = Number((timestamp >> 48n) & 0x0fffn);
  if (version === 1) {
    buffer.writeUInt32BE(timeLow, 0);
    buffer.writeUInt16BE(timeMid, 4);
    buffer.writeUInt16BE((timeHigh & 0x0fff) | 0x1000, 6);
  } else {
    buffer[0] = Number((timestamp >> 52n) & 0xffn);
    buffer[1] = Number((timestamp >> 44n) & 0xffn);
    buffer[2] = Number((timestamp >> 36n) & 0xffn);
    buffer[3] = Number((timestamp >> 28n) & 0xffn);
    buffer[4] = Number((timestamp >> 20n) & 0xffn);
    buffer[5] = Number((timestamp >> 12n) & 0xffn);
    buffer[6] = 0x60 | Number((timestamp >> 8n) & 0x0fn);
    buffer[7] = Number(timestamp & 0xffn);
  }
  buffer[8] = 0x80 | ((clockSequence >> 8) & 0x3f);
  buffer[9] = clockSequence & 0xff;
  node.copy(buffer, 10, 0, 6);
  return buffer;
}
function nextV1Bytes(version, useRealNode) {
  const wall = v1WallTimestamp();
  let timestamp;
  if (wall <= V1_CLOCK.lastWall) {
    if (wall < V1_CLOCK.lastWall) V1_CLOCK.clockSequence = (V1_CLOCK.clockSequence + 1) & 0x3fff;
    timestamp = V1_CLOCK.lastTimestamp + 1n;
  } else {
    timestamp = wall > V1_CLOCK.lastTimestamp + 1n ? wall : V1_CLOCK.lastTimestamp + 1n;
  }
  V1_CLOCK.lastWall = wall;
  V1_CLOCK.lastTimestamp = timestamp;
  let node = v1RandomNode();
  if (useRealNode) {
    const mac = uuidLocalMac();
    if (mac) node = Buffer.from(mac);
  }
  return v1Compose(timestamp, V1_CLOCK.clockSequence, node, version);
}

const V7_STATE = { lastMillis: 0, counter: 0 };
function makeV7Bytes() {
  const millis = Date.now();
  if (millis === V7_STATE.lastMillis) V7_STATE.counter = (V7_STATE.counter + 1) & 0x0fff;
  else {
    V7_STATE.lastMillis = millis;
    V7_STATE.counter = randomInt(0, 0x3ff);
  }
  const counter = V7_STATE.counter;
  const buffer = Buffer.alloc(16);
  let remaining = BigInt(millis);
  for (let i = 5; i >= 0; i -= 1) {
    buffer[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  buffer[6] = 0x70 | ((counter >> 8) & 0x0f);
  buffer[7] = counter & 0xff;
  crypto.randomFillSync(buffer, 8, 8);
  buffer[8] = (buffer[8] & 0x3f) | 0x80;
  return buffer;
}

function uuidVersion(version, namespaceValue, name, options = {}) {
  const normalized = typeof version === 'number' ? `v${version}` : String(version || 'v4').toLowerCase();
  const versionNumber = Number(normalized.replace(/^v/, ''));
  if (![1, 3, 4, 5, 6, 7].includes(versionNumber)) throw new Error('UUID 版本仅支持 1/3/4/5/6/7');
  let bytes;
  if (versionNumber === 4) {
    bytes = crypto.randomBytes(16);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
  } else if (versionNumber === 1 || versionNumber === 6) {
    const useRealNode = !!(options.useRealNode || options.useMac || options.node === 'mac' || options.mac);
    bytes = nextV1Bytes(versionNumber, useRealNode);
  } else if (versionNumber === 7) {
    bytes = makeV7Bytes();
  } else {
    const namespace = resolveNamespace(namespaceValue);
    const namespaceBytes = Buffer.from(namespace.replace(/-/g, ''), 'hex');
    const hash = crypto.createHash(versionNumber === 3 ? 'md5' : 'sha1')
      .update(namespaceBytes).update(String(name ?? ''), 'utf8').digest();
    bytes = Buffer.from(hash.subarray(0, 16));
    bytes[6] = (bytes[6] & 0x0f) | (versionNumber << 4);
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
  }
  return canonicalUuid(bytes);
}

const UUID_VARIANT_TITLES = {
  ncs: 'NCS（老 Apollo）',
  rfc4122: 'RFC 4122 / 9562',
  microsoft: 'Microsoft GUID',
  future: '保留（未来定义）'
};
function uuidVariantOf(byte) {
  if ((byte & 0x80) === 0) return 'ncs';
  if ((byte & 0xc0) === 0x80) return 'rfc4122';
  if ((byte & 0xe0) === 0xc0) return 'microsoft';
  return 'future';
}
function uuidNodeDescription(nodeHex) {
  if (nodeHex.length !== 12) return '节点';
  const first = parseInt(nodeHex.slice(0, 2), 16);
  const text = nodeHex.match(/../g).join(':').toUpperCase();
  if ((first & 0x01) === 1) return `${text}（随机生成的节点，多播位置 1，不泄露网卡）`;
  return `${text}（看起来是真实网卡的 MAC）`;
}
function uuidVersionNote(version) {
  switch (version) {
    case 1: return '时间戳 + MAC 地址';
    case 2: return 'DCE Security（已废弃，很少见）';
    case 3: return 'MD5 名字散列';
    case 4: return '随机数';
    case 5: return 'SHA-1 名字散列';
    case 6: return 'v1 重排（可排序）';
    case 7: return 'Unix 毫秒 + 随机（可排序）';
    case 8: return '自定义（RFC 9562 实验位）';
    default: return '未指定';
  }
}

function parseUuid(input) {
  const bytes = uuidBytesFromText(input);
  const hexRange = (start, end) => bytes.subarray(start, end).toString('hex');
  const version = (bytes[6] >> 4) & 0x0f;
  const variant = uuidVariantOf(bytes[8]);
  const variantTitle = UUID_VARIANT_TITLES[variant];
  const timeLow = hexRange(0, 4);
  const timeMid = hexRange(4, 6);
  const versionNibble = version.toString(16);
  const timeHigh12 = ((bytes[6] & 0x0f) << 8) | bytes[7];
  const timeHigh = timeHigh12.toString(16).padStart(3, '0');
  const variantTop = (bytes[8] >> 6) & 0x03;
  const variantBits = variantTop.toString(2).padStart(2, '0');
  const variantLabel = `${variantBits}（${variantTitle}）`;
  const clockSeq = ((bytes[8] & 0x3f) << 8) | bytes[9];
  const nodeHex = hexRange(10, 16);
  const fields = [];
  let timestamp = null;
  let timestampDetail = null;
  let clockSequence = null;
  let node = null;
  let nodeDetail = null;
  const warnings = [];
  const pushField = (name, bits, hex, meaning) => fields.push({ name, bits, hex, meaning });

  if (version === 1 || version === 6) {
    let ts;
    if (version === 1) {
      const low = BigInt(bytes.readUInt32BE(0));
      const mid = BigInt(bytes.readUInt16BE(4));
      ts = (BigInt(timeHigh12) << 48n) | (mid << 32n) | low;
    } else {
      const high = BigInt(bytes.readUInt32BE(0)) << 28n;
      const mid = BigInt(bytes.readUInt16BE(4)) << 12n;
      const low = BigInt(timeHigh12);
      ts = high | mid | low;
    }
    const unixSeconds = Number(ts) / 10000000 - 12219292800;
    timestamp = new Date(unixSeconds * 1000).toISOString();
    timestampDetail = `100 纳秒计数 ${ts}（起点 1582-10-15 00:00:00 UTC）`;
    clockSequence = clockSeq;
    node = nodeHex;
    nodeDetail = uuidNodeDescription(nodeHex);
    if (version === 1) warnings.push('v1 会暴露生成时间与网卡信息，对外接口里最好用 v4 或 v7');
    if (version === 1) {
      pushField('time_low', '32 位', timeLow, '时间戳最低 32 位');
      pushField('time_mid', '16 位', timeMid, '时间戳中间 16 位');
      pushField('version', '4 位', versionNibble, '版本号 = 1');
      pushField('time_high', '12 位', timeHigh, '时间戳最高 12 位');
      pushField('variant', '2 位', variantBits, `变体：${variantLabel}`);
      pushField('clock_seq', '14 位', hexRange(8, 10), `变体位 ${variantBits} ＋ 时钟序列 ${clockSeq}，防同一时刻重复`);
      pushField('node', '48 位', nodeHex, nodeDetail || '节点');
    } else {
      pushField('time_high', '32 位', hexRange(0, 4), '时间戳最高 32 位');
      pushField('time_mid', '16 位', hexRange(4, 6), '时间戳中间 16 位');
      pushField('version', '4 位', versionNibble, '版本号 = 6');
      pushField('time_low', '12 位', timeHigh, '时间戳最低 12 位');
      pushField('variant', '2 位', variantBits, `变体：${variantLabel}`);
      pushField('clock_seq', '14 位', hexRange(8, 10), `变体位 ${variantBits} ＋ 时钟序列 ${clockSeq}，防同一时刻重复`);
      pushField('node', '48 位', nodeHex, nodeDetail || '节点');
    }
  } else if (version === 7) {
    const millis = Number(BigInt('0x' + hexRange(0, 6)));
    timestamp = new Date(millis).toISOString();
    timestampDetail = `Unix 毫秒 ${millis}，前 48 位就是它，所以按字符串排序=按时间排序`;
    pushField('unix_ts_ms', '48 位', hexRange(0, 6), 'Unix 毫秒时间戳');
    pushField('ver + rand_a', '16 位', hexRange(4, 8), '版本号 7 + 12 位随机数');
    pushField('variant + rand_b', '16 位', hexRange(8, 10), '变体 + 62 位随机数开头');
    pushField('rand_b', '48 位', nodeHex, '剩余随机数');
  } else if (version === 3 || version === 5) {
    const algorithm = version === 3 ? 'MD5' : 'SHA-1';
    pushField('digest[0..6]', '48 位', hexRange(0, 6), `${algorithm} 摘要前 6 字节，原样保留`);
    pushField('version', '4 位', versionNibble, `版本号 = ${version}`);
    pushField('digest[6].low', '4 位', (bytes[6] & 0x0f).toString(16), '摘要第 7 字节的低 4 位');
    pushField('digest[7]', '8 位', hexRange(7, 8), '摘要第 8 字节');
    pushField('variant', '2 位', variantBits, `变体：${variantLabel}`);
    pushField('digest[8..16]', '54 位', (bytes[8] & 0x3f).toString(16).padStart(2, '0') + hexRange(9, 16), '摘要剩余部分');
    warnings.push('名字散列不可逆：从这个 UUID 反推不出原始名字，只能拿同样的名字重新算一遍比对');
  } else if (version === 4) {
    pushField('random_a', '48 位', timeLow + timeMid, '随机数');
    pushField('version', '4 位', versionNibble, '版本号 = 4');
    pushField('random_b', '12 位', timeHigh, '随机数');
    pushField('variant', '2 位', variantBits, `变体：${variantLabel}`);
    pushField('random_c', '62 位', hexRange(9, 10) + nodeHex, '随机数');
  } else {
    pushField('前 48 位', '48 位', hexRange(0, 6), '按版本自定义');
    pushField('version', '4 位', versionNibble, version === 0 ? '未指定' : `版本号 = ${version}`);
    pushField('后 60 位', '60 位', timeHigh + variantBits + hexRange(9, 16), '按版本自定义');
    if (version === 2) warnings.push('v2 是 DCE Security，早就废弃了；还能见到多半是历史数据');
  }
  if (variant !== 'rfc4122') warnings.push(`变体是 ${variantTitle}，不是常规的 RFC 4122 变体，可能有兼容问题`);
  const allZero = bytes.every((byte) => byte === 0);
  const allFF = bytes.every((byte) => byte === 0xff);
  if (allZero) warnings.push('这是全零的 Nil UUID，一般表示"没有值"');
  else if (allFF) warnings.push('这是全 F 的 Max UUID（RFC 9562 新增），一般表示"最大值/哨兵"');

  const canonical = canonicalUuid(bytes);
  const compact = bytes.toString('hex');
  const urn = `urn:uuid:${canonical}`;
  return {
    canonical, compact, urn,
    formats: { standard: canonical, compact, urn, braced: `{${canonical}}` },
    timestampMilliseconds: timestamp && !Number.isNaN(Date.parse(timestamp)) ? Date.parse(timestamp) : null,
    version,
    versionTitle: version === 0 ? '未指定（Nil UUID）' : `v${version}`,
    versionNote: uuidVersionNote(version),
    variant,
    variantTitle,
    variantStandard: variant === 'rfc4122',
    fields,
    timestamp,
    timestampDetail,
    clockSequence,
    node,
    nodeDetail,
    warnings,
    isNil: allZero,
    isMax: allFF
  };
}

// MARK: - 短语密码

const PASSPHRASE_TAIL_SYMBOLS = ['!', '@', '#', '$', '%', '&', '*', '?'];
const PASSPHRASE_WORDLISTS = {
  chinese: { id: 'chinese', title: '中文常用词', words: ZH_PAIRS.map(([text]) => text), pinyin: ZH_PAIRS.map(([, pinyin]) => pinyin), isASCII: false, note: '全是生活里的双字词，最好记；但不少网站不接受中文，那种地方切到拼音' },
  pinyin: { id: 'pinyin', title: '拼音', words: ZH_PAIRS.map(([, pinyin]) => pinyin), isASCII: true, note: '念着还是中文词，写出来是纯字母，哪儿都能用' },
  english: { id: 'english', title: '英文短词', words: EN_WORDS, isASCII: true, note: '词最多，同样词数比中文更结实；只要会念就记得住' }
};
const PASSPHRASE_LANGUAGE_ALIASES = {
  zh: 'chinese', chinese: 'chinese', '中文': 'chinese', '中文常用词': 'chinese',
  pinyin: 'pinyin', '拼音': 'pinyin',
  en: 'english', english: 'english', '英文': 'english', '英文短词': 'english'
};
const PASSPHRASE_SEPARATORS = {
  dash: '-', '-': '-', underscore: '_', '_': '_', dot: '.', '.': '.', space: ' ', ' ': ' ', tight: ''
};
const PASSPHRASE_LEVELS = {
  weak: { id: 'weak', title: '很弱', advice: '只适合随手注册的论坛小号，真正在意的账号别用' },
  thin: { id: 'thin', title: '偏弱', advice: '能挡住随手乱试的人，挡不住专门盯着你的。再加一两个词' },
  fair: { id: 'fair', title: '够用', advice: '日常账号够用：邮箱、购物、社交。但要是网站被拖库又没做哈希防护，GPU 几个月就能试出来——重要账号建议再来一个词' },
  strong: { id: 'strong', title: '强', advice: '三种攻击都过 100 年线，重要账号可以放心用：主邮箱、网盘、密码管理器' },
  excellent: { id: 'excellent', title: '很强', advice: '连离线暴力破解都够不着，拿它当主密码正合适' }
};
function passphraseLevelForBits(bits) {
  if (bits < 35) return PASSPHRASE_LEVELS.weak;
  if (bits < 50) return PASSPHRASE_LEVELS.thin;
  if (bits < 70) return PASSPHRASE_LEVELS.fair;
  if (bits < 85) return PASSPHRASE_LEVELS.strong;
  return PASSPHRASE_LEVELS.excellent;
}
const PASSPHRASE_ATTACK_PROFILES = [
  { id: 'online', scenario: '有人在登录框前慢慢试', detail: '限速、验证码、错误锁定都算上，每秒能试 1000 次已经算他厉害', rate: 1000 },
  { id: 'slow', scenario: '网站被拖库后离线破解', detail: '网站用了 bcrypt 这类慢哈希，每秒 1 万次', rate: 10000 },
  { id: 'fast', scenario: '同上，但网站没做哈希防护', detail: 'GPU 集群硬打 MD5/SHA-1，每秒 1000 亿次', rate: 100000000000 }
];
function humanDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds < 1) return '眨眼之间';
  const minute = 60;
  const hour = minute * 60;
  const day = hour * 24;
  const month = day * 30.44;
  const year = day * 365.25;
  if (seconds < minute) return `${Math.round(seconds)} 秒`;
  if (seconds < hour) return `${Math.round(seconds / minute)} 分钟`;
  if (seconds < day) return `${Math.round(seconds / hour)} 小时`;
  if (seconds < month) return `${Math.round(seconds / day)} 天`;
  if (seconds < year) return `${Math.round(seconds / month)} 个月`;
  const years = seconds / year;
  if (years < 10) return `${years.toFixed(1)} 年`;
  if (years < 10000) return `${Math.round(years)} 年`;
  if (years < 100000000) return `${(years / 10000).toFixed(0)} 万年`;
  if (years < 13800000000) return `${(years / 100000000).toFixed(0)} 亿年`;
  const universes = years / 13800000000;
  if (universes < 10000) return `约 ${universes.toFixed(0)} 个宇宙年龄`;
  return `约 10^${Math.log10(years).toFixed(0)} 年`;
}
function passphraseCrackEstimates(bits) {
  const hundredYears = 100 * 365.25 * 86400;
  return PASSPHRASE_ATTACK_PROFILES.map((profile) => {
    const seconds = Math.pow(2, bits - 1) / profile.rate;
    return {
      id: profile.id, scenario: profile.scenario, detail: profile.detail,
      rate: profile.rate, seconds,
      duration: humanDuration(seconds),
      safe: seconds > hundredYears
    };
  });
}
function generatePassphrase(options) {
  const key = PASSPHRASE_LANGUAGE_ALIASES[String(options.wordlist ?? options.language ?? 'chinese').toLowerCase()]
    || PASSPHRASE_LANGUAGE_ALIASES[options.wordlist ?? options.language]
    || 'chinese';
  const list = PASSPHRASE_WORDLISTS[key];
  const pool = list.words;
  const size = pool.length;
  const requested = toInt(options.wordCount ?? options.words, 7);
  const count = clamp(requested, 3, Math.min(10, size));
  // 不放回抽词：部分 Fisher-Yates 洗牌
  const indices = Array.from({ length: size }, (_, i) => i);
  for (let slot = 0; slot < count; slot += 1) {
    const swap = randomInt(slot, size - 1);
    [indices[slot], indices[swap]] = [indices[swap], indices[slot]];
  }
  const chosen = indices.slice(0, count);
  let words = chosen.map((index) => pool[index]);
  let pinyinWords = key === 'chinese' ? chosen.map((index) => list.pinyin[index]) : null;
  const capitalize = !!options.capitalize;
  const cap = (word) => (word ? word.charAt(0).toUpperCase() + word.slice(1) : word);
  if (capitalize) {
    words = words.map(cap);
    if (pinyinWords) pinyinWords = pinyinWords.map(cap);
  }
  const tailDigits = options.tailDigits === undefined ? !!options.number : !!options.tailDigits;
  const tailSymbol = !!options.tailSymbol;
  let suffix = '';
  if (tailDigits) suffix += String(randomInt(10, 99));
  if (tailSymbol) suffix += PASSPHRASE_TAIL_SYMBOLS[randomInt(0, PASSPHRASE_TAIL_SYMBOLS.length - 1)];
  let separator = options.separator;
  if (separator === undefined || separator === null) separator = '-';
  const sepKey = String(separator).toLowerCase();
  if (Object.prototype.hasOwnProperty.call(PASSPHRASE_SEPARATORS, sepKey)) separator = PASSPHRASE_SEPARATORS[sepKey];
  separator = String(separator);
  const text = words.join(separator) + suffix;
  const pinyin = pinyinWords ? pinyinWords.join(separator) + suffix : null;
  let bits = 0;
  for (let offset = 0; offset < count; offset += 1) bits += Math.log2(size - offset);
  if (tailDigits) bits += Math.log2(100);
  if (tailSymbol) bits += Math.log2(PASSPHRASE_TAIL_SYMBOLS.length);
  const level = passphraseLevelForBits(bits);
  const isASCII = /^[\x00-\x7F]*$/.test(text);
  const wordBits = Math.log2(size);
  const tailBits = bits - (() => {
    let plain = 0;
    for (let offset = 0; offset < count; offset += 1) plain += Math.log2(size - offset);
    return plain;
  })();
  const warnings = [];
  if (usesTailPattern(tailDigits, tailSymbol)) {
    warnings.push('尾缀数字/符号只有固定两位和一些符号，熵远低于正文单词；它们只是让密码符合网站的复杂度要求，不应视为主要强度来源。');
    warnings.push('别在多个网站重复使用同一个尾缀模式；更不要在密码里放生日、手机号后两位这类能被猜到的数字。');
  }
  return {
    value: text,
    text,
    words: count, // 兼容旧结构：词数
    wordList: words,
    wordCount: count,
    wordlist: key,
    separator,
    suffix,
    pinyin,
    bits,
    level,
    crackTimes: passphraseCrackEstimates(bits),
    isASCII,
    length: text.length,
    usesTailPattern: usesTailPattern(tailDigits, tailSymbol),
    wordBits,
    tailBits,
    tailPattern: `${tailDigits ? '两位数字' : ''}${tailDigits && tailSymbol ? ' + ' : ''}${tailSymbol ? '一个符号' : ''}` || '无',
    warnings,
    wordlistInfo: {
      id: list.id, title: list.title, count: size, note: list.note,
      bitsPerWord: Math.log2(size), isASCII: list.isASCII
    }
  };
}
function usesTailPattern(tailDigits, tailSymbol) { return !!(tailDigits || tailSymbol); }

// MARK: - 纯数字 PIN

const PIN_LENGTH_CHOICES = [4, 6, 8, 10, 12];
const PIN_COUNTS = [1, 5, 10];
const PIN_SCENARIOS = [
  { id: 'phone', title: '手机锁屏 / 平板', advice: '优先使用 6 位以上随机 PIN；别用生日、纪念日、连续数字。连续错误会触发系统锁定或抹除，但也别把重要账号的恢复码只放在手机里。', recommendedLength: 6 },
  { id: 'bank', title: '银行卡 / 支付密码', advice: '银行卡通常固定 6 位，只能本人在 ATM 或 POS 上使用。不要在多个银行卡间重复，也别和手机锁屏用同一组。', recommendedLength: 6 },
  { id: 'door', title: '门禁 / 保险箱 / 门锁', advice: '4 位可以挡住随手试的人，但物理按键会留下指纹痕迹。定期更换，别让同一组 PIN 出现在任何联网账号里。', recommendedLength: 4 },
  { id: 'router', title: '路由器 / 设备管理 PIN', advice: '设备管理 PIN 通常只在本地使用；如果设备暴露在公网，请改为强密码并关闭远程管理。', recommendedLength: 8 },
  { id: 'sim', title: 'SIM 卡 / 语音信箱', advice: '运营商默认 PIN/PUK 应在拿到后立即修改；PUK 输错多次会锁卡，妥善保管。', recommendedLength: 4 },
  { id: 'locker', title: '共享储物柜 / 临时门禁', advice: '这类一次性 PIN 可以在使用后立即更换或作废；不要在共享设备上保存个人常用 PIN。', recommendedLength: 6 }
];
const PIN_BLOCKED = new Set([
  '0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999',
  '1234', '4321', '0123', '3210', '1212', '2121', '1122', '2211', '1010', '0101',
  '0987', '6789', '2580', '0852', '1472', '1593',
  '12345', '123456', '654321', '111111', '000000', '121212', '112233', '123123',
  '456789', '987654', '159753', '147258', '1111111', '1234567', '7654321',
  '12345678', '11111111', '87654321'
]);
function isWeakPin(pin) {
  if (!pin) return true;
  if (PIN_BLOCKED.has(pin)) return true;
  if ([...pin].every((char) => char === pin[0])) return true;
  const values = [...pin].map(Number);
  if (values.some((value) => !Number.isFinite(value))) return true;
  let ascending = true;
  let descending = true;
  for (let i = 1; i < values.length; i += 1) {
    const step = values[i] - values[i - 1];
    if (step !== 1) ascending = false;
    if (step !== -1) descending = false;
  }
  if (ascending || descending) return true;
  for (let period = 1; period < pin.length; period += 1) {
    if (pin.length % period !== 0) continue;
    const unit = pin.slice(0, period);
    let repeated = true;
    for (let cursor = period; cursor < pin.length; cursor += period) {
      if (pin.slice(cursor, cursor + period) !== unit) { repeated = false; break; }
    }
    if (repeated) return true;
  }
  return false;
}
function generateOnePin(length) {
  let candidate = '';
  for (let attempt = 0; attempt < 400; attempt += 1) {
    candidate = digits(length);
    if (!isWeakPin(candidate)) return candidate;
  }
  return candidate;
}
function pinGrouped(pin) {
  if (pin.length <= 4) return pin;
  const chunks = [];
  for (let cursor = 0; cursor < pin.length; cursor += 4) chunks.push(pin.slice(cursor, cursor + 4));
  return chunks.join(' ');
}
function pinLockoutHitChance(length, attempts = 3) {
  return attempts / Math.pow(10, Math.max(0, length));
}
function generatePins(length, count) {
  const size = Math.max(1, toInt(length, 6));
  const total = Math.max(0, toInt(count, 5));
  return Array.from({ length: total }, () => generateOnePin(size));
}
function formatPinSpace(length) {
  const total = Math.pow(10, Math.max(0, length));
  return `${total.toLocaleString('en-US')} 种`;
}

// MARK: - 短 ID

const SHORT_STYLES = ['uuidStandard', 'uuidNoDash', 'uuidBase62', 'nanoID', 'base62', 'base36', 'numeric', 'inviteCode'];
const SHORT_STYLE_INFO = [
  { id: 'uuidStandard', title: 'UUID v4', fixedLength: 36, defaultLength: 36, lengthRange: [36, 36], note: 'RFC 4122 标准写法，8-4-4-4-12' },
  { id: 'uuidNoDash', title: 'UUID 去横线', fixedLength: 32, defaultLength: 32, lengthRange: [32, 32], note: '32 位十六进制，去掉连字符，常见于数据库主键' },
  { id: 'uuidBase62', title: 'UUID 转 Base62', fixedLength: 22, defaultLength: 22, lengthRange: [22, 22], note: '128 位压到 62 进制，22 个字符，比十六进制短 1/3' },
  { id: 'nanoID', title: 'NanoID', fixedLength: null, defaultLength: 21, lengthRange: [4, 64], note: 'URL 安全字符集，默认 21 位约 126 bit 随机' },
  { id: 'base62', title: 'Base62', fixedLength: null, defaultLength: 12, lengthRange: [4, 64], note: '0-9A-Za-z 随机，长度自定' },
  { id: 'base36', title: 'Base36', fixedLength: null, defaultLength: 16, lengthRange: [4, 48], note: '0-9A-Z 随机，比 Base62 更保守' },
  { id: 'numeric', title: '纯数字', fixedLength: null, defaultLength: 16, lengthRange: [4, 48], note: '纯数字，适合订单号这类场景' },
  { id: 'inviteCode', title: '邀请码风格', fixedLength: null, defaultLength: 8, lengthRange: [4, 32], note: '去掉了 0/O/1/I/L 等易混字符，适合让人手抄' }
];
function randomFromAlphabet(alphabet, length) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet[randomInt(0, alphabet.length - 1)];
  return out;
}
function uuidToBase62(bytes) {
  const alphabet = ID_ALPHABET.base62;
  let value = BigInt(`0x${bytes.toString('hex')}`);
  if (value === 0n) return alphabet[0];
  let out = '';
  while (value > 0n) {
    out = alphabet[Number(value % 62n)] + out;
    value /= 62n;
  }
  return out;
}
function paddedUuidBase62() {
  const bytes = crypto.randomBytes(16);
  const encoded = uuidToBase62(bytes);
  return encoded.length < 22 ? encoded.padStart(22, '0') : encoded;
}
function shortId(style, length) {
  const info = SHORT_STYLE_INFO.find((item) => item.id === style);
  if (!info) throw new Error('不认识的短 ID 样式');
  const [min, max] = info.lengthRange;
  const size = clamp(toInt(length, info.defaultLength), min, max);
  switch (style) {
    case 'uuidStandard': return uuidVersion(4);
    case 'uuidNoDash': return uuidVersion(4).replace(/-/g, '');
    case 'uuidBase62': return paddedUuidBase62();
    case 'nanoID': return randomFromAlphabet(ID_ALPHABET.nanoID, size);
    case 'base62': return randomFromAlphabet(ID_ALPHABET.base62, size);
    case 'base36': return randomFromAlphabet(ID_ALPHABET.base36, size);
    case 'numeric': return randomFromAlphabet(ID_ALPHABET.digits, size);
    case 'inviteCode': return randomFromAlphabet(ID_ALPHABET.readable, size);
    default: throw new Error('不认识的短 ID 样式');
  }
}

// MARK: - 雪花 ID

function legacySnowflakePreset(preset) {
  const workerBits = Math.min(5, preset.machineBits);
  return {
    ...preset,
    title: preset.title,
    workerBits,
    datacenterBits: Math.max(0, preset.machineBits - workerBits)
  };
}
const SNOWFLAKE_PRESETS = {
  twitter: legacySnowflakePreset({ id: 'twitter', title: 'Twitter', epoch: 1288834974657, machineBits: 10, sequenceBits: 12, machineID: 1 }),
  discord: legacySnowflakePreset({ id: 'discord', title: 'Discord', epoch: 1420070400000, machineBits: 10, sequenceBits: 12, machineID: 0 }),
  baidu: legacySnowflakePreset({ id: 'baidu', title: '百度 uid-generator', epoch: 1288834974657, machineBits: 22, sequenceBits: 13, machineID: 0 }),
  unix: legacySnowflakePreset({ id: 'unix', title: 'Unix 纪元', epoch: 0, machineBits: 10, sequenceBits: 12, machineID: 1 })
};
const SNOWFLAKE_ERRORS = {
  invalidNumber: '这不是一个合法的整数 ID',
  negative: '雪花 ID 是非负整数（最高位固定为 0）',
  machineOutOfRange: '机器号超出当前位宽能表示的范围',
  tooManyBits: '机器位 + 序列位不能超过 63 位'
};
function readSnowflakeConfig(payload = {}) {
  const preset = SNOWFLAKE_PRESETS[payload.preset] || SNOWFLAKE_PRESETS.twitter;
  let epoch = preset.epoch;
  if (payload.epoch !== undefined && payload.epoch !== null && String(payload.epoch).trim() !== '') {
    const parsedEpoch = Number(payload.epoch);
    if (!Number.isFinite(parsedEpoch) || !Number.isInteger(parsedEpoch)) throw new Error('纪元必须是整数毫秒时间戳');
    epoch = parsedEpoch;
  }
  let machineBits;
  if (payload.machineBits !== undefined && payload.machineBits !== null && payload.machineBits !== '') machineBits = toInt(payload.machineBits, preset.machineBits);
  else if (payload.workerBits !== undefined || payload.datacenterBits !== undefined) {
    const workerBits = toInt(payload.workerBits, preset.workerBits);
    const datacenterBits = toInt(payload.datacenterBits, preset.datacenterBits);
    machineBits = workerBits + datacenterBits;
  } else machineBits = preset.machineBits;
  let sequenceBits;
  if (payload.sequenceBits !== undefined && payload.sequenceBits !== null && payload.sequenceBits !== '') sequenceBits = toInt(payload.sequenceBits, preset.sequenceBits);
  else sequenceBits = preset.sequenceBits;
  if (machineBits < 1 || sequenceBits < 1) throw new Error('机器位与序列位至少各 1 位');
  if (machineBits + sequenceBits > 63) throw new Error(SNOWFLAKE_ERRORS.tooManyBits);
  const timeBits = 63 - machineBits - sequenceBits;
  const maxMachine = 2 ** machineBits - 1;
  const maxSequence = 2 ** sequenceBits - 1;
  let machineID;
  if (payload.machineID !== undefined || payload.machineId !== undefined) machineID = toInt(payload.machineID ?? payload.machineId, preset.machineID);
  else if (payload.workerId !== undefined || payload.datacenterId !== undefined) {
    const worker = toInt(payload.workerId, 0);
    const datacenter = toInt(payload.datacenterId, 0);
    const lowBits = Math.min(5, machineBits);
    const workerMask = (1 << lowBits) - 1;
    machineID = (worker & workerMask) | ((datacenter & maxMachine) << lowBits);
  } else machineID = preset.machineID;
  if (machineID < 0 || machineID > maxMachine) throw new Error(SNOWFLAKE_ERRORS.machineOutOfRange);
  return {
    epoch, machineBits, sequenceBits, machineID,
    timeBits, maxMachine, maxSequence,
    idsPerMillisecond: 2 ** sequenceBits,
    lifespanYears: (2 ** timeBits) / 1000 / 60 / 60 / 24 / 365.25,
    epochDate: new Date(epoch).toISOString()
  };
}
function formatSnowflakeDateTime(milliseconds) {
  const date = new Date(milliseconds);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (value, size = 2) => String(value).padStart(size, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}
function composeSnowflake(milliseconds, sequence, config) {
  const elapsed = BigInt(milliseconds) - BigInt(config.epoch);
  const timePart = elapsed << BigInt(config.machineBits + config.sequenceBits);
  const machinePart = BigInt(config.machineID) << BigInt(config.sequenceBits);
  const sequencePart = BigInt(sequence) & BigInt(config.maxSequence);
  return timePart | machinePart | sequencePart;
}
function makeSnowflake(options = {}) {
  const config = readSnowflakeConfig(options);
  const timestamp = options.timestamp !== undefined && String(options.timestamp).trim() !== ''
    ? toInt(options.timestamp, Date.now())
    : Date.now();
  if (timestamp < config.epoch) throw new Error('时间早于纪元，时间戳位无法表示');
  const sequence = options.sequence !== undefined && String(options.sequence).trim() !== ''
    ? clamp(toInt(options.sequence, 0), 0, config.maxSequence)
    : 0;
  const id = composeSnowflake(timestamp, sequence, config);
  if (id < 0n || id >= 1n << 63n) throw new Error('生成的 ID 超出 63 位范围，检查纪元与位宽配置');
  const binary63 = id.toString(2).padStart(63, '0');
  const timeDigits = binary63.slice(0, config.timeBits);
  const machineDigits = binary63.slice(config.timeBits, config.timeBits + config.machineBits);
  const seqDigits = binary63.slice(config.timeBits + config.machineBits);
  return {
    id: id.toString(),
    binary: id.toString(2).padStart(64, '0'),
    binary63,
    bits: binary63,
    hex: `0x${id.toString(16)}`,
    timestamp,
    time: new Date(timestamp).toISOString(),
    date: formatSnowflakeDateTime(timestamp),
    machineID: config.machineID,
    sequence,
    config,
    segments: [
      { id: 'time', title: '时间戳', digits: timeDigits, bits: config.timeBits, value: timestamp - config.epoch, meaning: `距纪元 ${formatSnowflakeDateTime(config.epoch)} 的毫秒数` },
      { id: 'machine', title: '机器 / 工作节点', digits: machineDigits, bits: config.machineBits, value: config.machineID, meaning: `机器号 ${config.machineID}（上限 ${config.maxMachine}）` },
      { id: 'sequence', title: '序列号', digits: seqDigits, bits: config.sequenceBits, value: sequence, meaning: `同一毫秒内的第 ${sequence + 1} 个（上限 ${config.idsPerMillisecond} 个）` }
    ]
  };
}
function decodeSnowflake(rawId, payload = {}) {
  const config = readSnowflakeConfig(payload);
  const text = String(rawId ?? '').trim();
  if (!/^-?\d+$/.test(text)) throw new Error(SNOWFLAKE_ERRORS.invalidNumber);
  const raw = BigInt(text);
  if (raw < 0n) throw new Error(SNOWFLAKE_ERRORS.negative);
  const sequenceMask = BigInt(config.maxSequence);
  const machineMask = BigInt(config.maxMachine);
  const sequence = Number(raw & sequenceMask);
  const machineID = Number((raw >> BigInt(config.sequenceBits)) & machineMask);
  const elapsed = raw >> BigInt(config.machineBits + config.sequenceBits);
  const timestamp = Number(elapsed) + config.epoch;
  const binary63 = raw.toString(2).padStart(63, '0');
  const timeDigits = binary63.slice(0, config.timeBits);
  const machineDigits = binary63.slice(config.timeBits, config.timeBits + config.machineBits);
  const seqDigits = binary63.slice(config.timeBits + config.machineBits);
  const date = new Date(timestamp);
  const notes = [];
  const now = Date.now();
  if (Number.isNaN(timestamp) || timestamp > now + 60000) notes.push('解析出的时间在未来，纪元或位宽配置可能不对');
  if (timestamp < 0) notes.push('解析出的时间早于 1970 年，时间位宽多半配错了');
  if (notes.length === 0) notes.push('时间落点正常，位宽配置与 ID 自洽');
  const lowBits = Math.min(5, config.machineBits);
  const workerMask = (1 << lowBits) - 1;
  const segments = [
    { id: 'time', title: '时间戳', digits: timeDigits, bits: config.timeBits, value: Number(elapsed), startBit: config.machineBits + config.sequenceBits, meaning: `距纪元 ${formatSnowflakeDateTime(config.epoch)} 过了 ${elapsed} ms` },
    { id: 'machine', title: '机器 / 工作节点', digits: machineDigits, bits: config.machineBits, value: machineID, startBit: config.sequenceBits, meaning: `机器号 ${machineID}（上限 ${config.maxMachine}）` },
    { id: 'sequence', title: '序列号', digits: seqDigits, bits: config.sequenceBits, value: sequence, startBit: 0, meaning: `同一毫秒内的第 ${sequence + 1} 个（上限 ${config.idsPerMillisecond} 个）` }
  ];
  return {
    id: raw.toString(),
    binary: raw.toString(2).padStart(64, '0'),
    binary63,
    bits: binary63,
    hex: `0x${raw.toString(16)}`,
    timestamp,
    timestampMilliseconds: timestamp,
    time: Number.isNaN(timestamp) ? null : date.toISOString(),
    date: formatSnowflakeDateTime(timestamp),
    workerId: machineID & workerMask,
    datacenterId: machineID >> lowBits,
    machineID,
    sequence,
    elapsed: Number(elapsed),
    segments,
    config,
    sanity: notes,
    configDate: formatSnowflakeDateTime(config.epoch)
  };
}

module.exports = function register() {
  return {
    async 'generator.faker'(payload = {}) {
      const kind = payload.kind || 'idCard';
      const meta = fakerKindMeta(kind);
      if (!meta) throw new Error('不认识这种生成类型');
      const count = clamp(toInt(payload.count, 1), 1, 200);
      const gender = FAKER_GENDERS.some((item) => item.id === payload.gender) ? payload.gender : 'any';
      const carrier = PHONE_CARRIERS.some((item) => item.id === payload.carrier) ? payload.carrier : 'any';
      const items = [];
      const seen = new Set();
      let attempts = 0;
      while (items.length < count && attempts < count * 12) {
        attempts += 1;
        const item = faker(kind, gender, carrier);
        if (seen.has(item.value)) continue;
        seen.add(item.value);
        items.push({ ...item, label: meta.label });
      }
      return { items, kind, label: meta.label, kinds: FAKER_KINDS, genders: FAKER_GENDERS, carriers: PHONE_CARRIERS };
    },
    async 'generator.faker.validateIdCard'(payload = {}) {
      const value = String(payload.value ?? payload.id ?? '').trim();
      const valid = validateIDCard(value);
      return { valid, value, length: value.length };
    },
    async 'generator.uuid'(payload = {}) {
      const version = payload.version || 'v4';
      const versionNumber = Number(String(version).replace(/^v/i, ''));
      if (![1, 3, 4, 5, 6, 7].includes(versionNumber)) throw new Error('UUID 版本仅支持 1/3/4/5/6/7');
      const options = { useRealNode: !!(payload.useRealNode || payload.useMac || payload.node === 'mac' || payload.mac) };
      let names = [];
      if (payload.names !== undefined && payload.names !== null) {
        if (Array.isArray(payload.names)) names = payload.names.map((item) => String(item).trim()).filter((item) => item !== '');
        else names = String(payload.names).split(/[\r\n,]+/).map((item) => item.trim()).filter((item) => item !== '');
      } else if (payload.name !== undefined && payload.name !== null && (versionNumber === 3 || versionNumber === 5)) {
        names = String(payload.name).split(/[\r\n,]+/).map((item) => item.trim()).filter((item) => item !== '');
      }
      let entries;
      if ((versionNumber === 3 || versionNumber === 5) && names.length > 0) {
        const namespace = resolveNamespace(payload.namespace);
        entries = names.map((name) => ({ name, value: uuidVersion(versionNumber, namespace, name) }));
      } else {
        const count = (versionNumber === 3 || versionNumber === 5)
          ? 1
          : clamp(toInt(payload.count, 1), 1, 200);
        const values = [];
        for (let i = 0; i < count; i += 1) values.push(uuidVersion(versionNumber, payload.namespace, payload.name, options));
        entries = values.map((value) => ({ name: payload.name === undefined ? null : String(payload.name), value }));
      }
      const values = entries.map((entry) => {
        let value = entry.value;
        if (payload.uppercase) value = value.toUpperCase();
        if (payload.noHyphen) value = value.replace(/-/g, '');
        entry.output = value;
        return value;
      });
      return {
        values,
        entries: entries.map((entry) => {
          let parsed = null;
          try { parsed = parseUuid(entry.output); } catch (error) { parsed = null; }
          return { name: entry.name, value: entry.output, parsed };
        }),
        namespaces: UUID_NAMESPACE_LABELS,
        version: `v${versionNumber}`,
        node: options.useRealNode ? 'mac' : 'random',
        nodeMac: options.useRealNode
          ? (() => {
            const bytes = uuidLocalMac();
            return bytes ? bytes.map((byte) => byte.toString(16).padStart(2, '0')).join(':') : null;
          })()
          : null
      };
    },
    async 'generator.uuidVersions'() {
      return {
        versions: ['v1', 'v3', 'v4', 'v5', 'v6', 'v7'],
        notes: UUID_VERSION_NOTES,
        namespaces: UUID_NAMESPACE_LABELS
      };
    },
    async 'generator.uuid.parse'(payload = {}) {
      const input = payload.value ?? payload.text ?? payload.uuid ?? payload.input ?? '';
      return { result: parseUuid(input) };
    },
    async 'generator.passphrase'(payload = {}) {
      return generatePassphrase(payload);
    },
    async 'generator.passphraseMeta'() {
      return {
        wordlists: Object.values(PASSPHRASE_WORDLISTS).map((list) => ({
          id: list.id, title: list.title, count: list.words.length,
          note: list.note, bitsPerWord: Math.log2(list.words.length),
          isASCII: list.isASCII
        }))
      };
    },
    async 'generator.pin'(payload = {}) {
      const length = PIN_LENGTH_CHOICES.includes(toInt(payload.length, 6)) ? toInt(payload.length, 6) : 6;
      const count = clamp(toInt(payload.count, 5), 1, 100);
      const pins = generatePins(length, count);
      const attempts = 3;
      const chance = pinLockoutHitChance(length, attempts);
      return {
        length, count, pins,
        grouped: pins.map(pinGrouped),
        space: Math.pow(10, length),
        spaceText: formatPinSpace(length),
        bits: length * Math.log2(10),
        attempts,
        hitChance: chance,
        chanceText: chance >= 0.001 ? `${(chance * 100).toFixed(2)}%` : `${(chance * 100).toFixed(4)}%`,
        lengthChoices: PIN_LENGTH_CHOICES,
        countChoices: PIN_COUNTS,
        note: '已避开全同、连号、重复段这些一眼能猜到的组合',
        scenarios: PIN_SCENARIOS,
        guidance: PIN_SCENARIOS.map((item) => ({
          ...item,
          recommended: item.recommendedLength === length,
          matchesLength: item.recommendedLength === length
        }))
      };
    },
    async 'generator.short'(payload = {}) {
      const count = clamp(toInt(payload.count, 1), 1, 1000);
      const style = payload.style || 'base62';
      const info = SHORT_STYLE_INFO.find((item) => item.id === style);
      if (!info) throw new Error('不认识的短 ID 样式');
      const values = [];
      const seen = new Set();
      let attempts = 0;
      while (values.length < count && attempts < count * 12) {
        attempts += 1;
        const value = shortId(style, payload.length);
        if (seen.has(value)) continue;
        seen.add(value);
        values.push(value);
      }
      return { values, styles: SHORT_STYLES, styleInfo: SHORT_STYLE_INFO, style };
    },
    async 'generator.snowflake'(payload = {}) {
      const config = readSnowflakeConfig(payload);
      const count = clamp(toInt(payload.count, 1), 1, 100);
      const timestamp = payload.timestamp !== undefined && String(payload.timestamp).trim() !== '' ? toInt(payload.timestamp, Date.now()) : Date.now();
      const baseSequence = payload.sequence !== undefined && String(payload.sequence).trim() !== '' ? clamp(toInt(payload.sequence, 0), 0, config.maxSequence) : 0;
      const results = [];
      let seq = baseSequence;
      for (let i = 0; i < count; i += 1) {
        const result = makeSnowflake({ ...payload, timestamp, sequence: seq, machineBits: config.machineBits, sequenceBits: config.sequenceBits, machineID: config.machineID, epoch: config.epoch });
        results.push(result);
        seq = (seq + 1) & config.maxSequence;
        if (seq === 0 && i + 1 < count) {
          // 序列用满：模拟等待到下一毫秒（固定时间戳时只回绕）
          if (payload.timestamp !== undefined && String(payload.timestamp).trim() !== '') seq = baseSequence;
        }
      }
      return { result: results[0], results, values: results.map((item) => item.id), presets: SNOWFLAKE_PRESETS, config };
    },
    async 'generator.snowflake.decode'(payload = {}) {
      return { result: decodeSnowflake(payload.id ?? payload.value, payload), presets: SNOWFLAKE_PRESETS };
    }
  };
};

module.exports.uuidVersion = uuidVersion;
module.exports.parseUuid = parseUuid;
module.exports.idCard = () => fakerIdCard('any').value;
module.exports.validateIDCard = validateIDCard;
module.exports.idCardCheckDigit = idCardCheckDigit;
module.exports.shortId = shortId;
module.exports.generatePassphrase = generatePassphrase;
module.exports.generatePins = generatePins;
module.exports.isWeakPin = isWeakPin;
module.exports.pinGrouped = pinGrouped;
module.exports.SHORT_STYLE_INFO = SHORT_STYLE_INFO;
module.exports.PASSPHRASE_WORDLISTS = PASSPHRASE_WORDLISTS;
module.exports.UUID_NAMESPACES = UUID_NAMESPACE_LABELS;
module.exports.SNOWFLAKE_PRESETS = SNOWFLAKE_PRESETS;
module.exports.FAKER_KINDS = FAKER_KINDS;
