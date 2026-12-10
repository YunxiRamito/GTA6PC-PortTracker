(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DanmakuActivity = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const SLOT_MS = 4000;
  const MINUTE_MS = 60000;
  const HOUR_MS = 60 * MINUTE_MS;
  const DEFAULT_ZONE = 'Asia/Shanghai';
  const MILESTONES = new Set([5, 10, 20, 50]);
  const FLOW_PHASES = new Set(['thinking', 'writing']);
  const ROTATING_PHASES = new Set(['waiting', 'thinking', 'writing', 'retry', 'compaction']);

  // Each row: 简体中文, 繁體中文 (converted from the first column), English, 日本語.
  const LABELS = {
    idle: ['空闲', '空閒', 'Idle', '待機'],
    waiting: ['等待回复', '等待回覆', 'Waiting', '応答待ち'],
    thinking: ['思考中', '思考中', 'Thinking', '思考中'],
    writing: ['输出中', '輸出中', 'Writing', '出力中'],
    retry: ['等待重试', '等待重試', 'Retrying', '再試行待ち'],
    compaction: ['压缩上下文', '壓縮上下文', 'Compacting', '文脈を圧縮中'],
    tool: ['调用工具中', '調用工具中', 'Calling a tool', 'ツール呼び出し中'],
    skill: ['查看技能', '查看技能', 'Checking skills', 'スキルを確認中'],
    approval: ['等待确认', '等待確認', 'Awaiting approval', '承認待ち'],
    question: ['等待回答', '等待回答', 'Awaiting answer', '回答待ち'],
    stopping: ['正在停止', '正在停止', 'Stopping', '停止中'],
  };

  // Tool identity never appears in visitor copy, including for known tools.
  const FIXED_LINES = {
    tool: ['让我看看“工具”', '讓我看看“工具”', 'Let me check the “tool”', '「ツール」を見てみます'],
    skill: ['每天都会提升自己', '每天都會提升自己', 'I get a little better every day', '毎日少しずつ成長します'],
  };

  const POOLS = {
    waiting: [
      ['等第一句浮上来', '等第一句浮上來', 'Waiting for the first line to surface', '最初の一文が浮かぶのを待っています'],
      ['回复还没起笔', '回覆還沒起筆', 'The reply has yet to begin', 'まだ返信は始まっていません'],
      ['等开场那几个字', '等開場那幾個字', 'Waiting for the opening words', '書き出しの言葉を待っています'],
      ['给回复留一拍', '給回覆留一拍', 'Giving the reply a beat to start', '返信が始まるまで、ひと呼吸'],
      ['第一行还在路上', '第一行還在路上', 'The first line is still on its way', '最初の一行はまだ届いていません'],
      ['等字落到屏幕上', '等字落到螢幕上', 'Waiting for words to reach the screen', '画面に文字が現れるのを待っています'],
      ['回声还没抵达', '回聲還沒抵達', 'No echo yet', 'こだまはまだ返ってきません'],
      ['冒个泡，等开场', '冒個泡，等開場', 'A small bubble before the reply', '返信を待ちながら、泡をひとつ'],
      ['等水面泛起波纹', '等水面泛起波紋', 'Waiting for the first ripple', '最初の波紋を待っています'],
      ['等一句话靠岸', '等一句話靠岸', 'Waiting for a sentence to come ashore', '一文が岸に着くのを待っています'],
      ['等回复开头', '等回覆開頭', 'Waiting for the reply to open', '返信の始まりを待っています'],
      ['这一轮刚开始', '這一輪剛開始', 'This turn is just getting started', 'このやり取りは始まったばかりです'],
      ['等候首字', '等候首字', 'Waiting for the first character', '最初の一文字を待っています'],
      ['先留出一行空白', '先留出一行空白', 'Leaving a blank line for now', 'ひとまず一行、空けておきます'],
      ['等文字露个头', '等文字露個頭', 'Waiting for a few words to peek out', '文字が顔を出すのを待っています'],
      ['这会儿还没出字', '這會兒還沒出字', 'Nothing has been written yet', '文字はまだ表示されていません'],
    ],
    thinking: [
      ['先把问题理顺', '先把問題理順', 'Making sense of the question', 'まずは質問を整理しています'],
      ['想一个好懂的开头', '想一個好懂的開頭', 'Looking for an easy way to start', 'わかりやすい書き出しを考えています'],
      ['在几种说法间挑一挑', '在幾種說法間挑一挑', 'Weighing a few ways to say it', 'いくつかの言い方を比べています'],
      ['把重点和细节分开', '把重點和細節分開', 'Separating the key point from the details', '要点と細部を分けています'],
      ['试着从另一头想', '試著從另一頭想', 'Looking at it from the other end', '反対側から考えてみています'],
      ['给这个问题多想一步', '給這個問題多想一步', 'Thinking one step further', 'もう一歩先まで考えています'],
      ['把线头接起来', '把線頭接起來', 'Connecting the loose ends', 'ばらばらの糸をつないでいます'],
      ['先找个切入点', '先找個切入點', 'Finding a way into the question', '質問への取っかかりを探しています'],
      ['把零散的想法排排队', '把零散的想法排排隊', 'Lining up a few scattered thoughts', '散らばった考えを並べています'],
      ['留意容易说错的地方', '留意容易說錯的地方', 'Watching for easy mistakes', '間違えやすいところに注意しています'],
      ['琢磨该从哪一句讲起', '琢磨該從哪一句講起', 'Considering the first sentence', 'どの一文から始めるか考えています'],
      ['想想怎么说得更清楚', '想想怎麼說得更清楚', 'Looking for a clearer explanation', 'もっとはっきり伝える方法を考えています'],
      ['掂量哪些细节有用', '掂量哪些細節有用', 'Considering which details would help', 'どの細部が役立つか考えています'],
      ['先把问题拆开看', '先把問題拆開看', 'Taking the question one piece at a time', '質問を小さく分けて考えています'],
      ['换个角度问一遍', '換個角度問一遍', 'Rephrasing the question for a fresh look', '問いを別の言葉に置き換えています'],
      ['想一个贴切的例子', '想一個貼切的例子', 'Considering a useful example', 'ぴったりの例を考えています'],
      ['先把范围想明白', '先把範圍想明白', 'Figuring out what the answer needs to cover', 'どこまで答えるか考えています'],
      ['琢磨先讲哪一部分', '琢磨先講哪一部分', 'Deciding which part to tackle first', 'どの話から始めるか考えています'],
      ['别让旁枝抢了重点', '別讓旁枝搶了重點', 'Keeping tangents out of the way', '話が本筋からそれないように考えています'],
      ['让想法先沉一沉', '讓想法先沉一沉', 'Giving the ideas a moment to settle', '考えが落ち着くまで、ひと呼吸'],
      ['顺着话题往下想', '順著話題往下想', 'Following the thread of the question', '話題の流れに沿って考えています'],
      ['想一个简练的说法', '想一個簡練的說法', 'Looking for a concise way to put it', '短く伝える言い方を考えています'],
      ['给不确定的地方留余地', '給不確定的地方留餘地', 'Leaving room for what is uncertain', '不確かなことは断言しないよう考えています'],
      ['试试把几条线并起来', '試試把幾條線並起來', 'Bringing a few strands together', 'いくつかの筋道を一つにまとめています'],
      ['想想怎样接上这一问', '想想怎樣接上這一問', 'Working out how to respond to this question', 'この問いにどう返すか考えています'],
      ['找找没留意到的角度', '找找沒留意到的角度', 'Looking for a perspective I may have missed', '見落とした視点がないか考えています'],
      ['给复杂的事找个简单讲法', '給複雜的事找個簡單講法', 'Finding a simple way to explain a tricky idea', '難しい話を簡単に説明する方法を考えています'],
      ['想想哪一步容易卡住', '想想哪一步容易卡住', 'Considering where an explanation might get tricky', '説明のつまずきやすいところを考えています'],
      ['先给回复搭个框架', '先給回覆搭個框架', 'Sketching an outline for the reply', '返信の骨組みを考えています'],
      ['把前后顺序理清', '把前後順序理清', 'Putting the ideas in a sensible order', '考えを伝える順番を整理しています'],
      ['在脑海里打个草稿', '在腦海裡打個草稿', 'Drafting the reply in my head', '頭の中で下書きしています'],
      ['准备一条清晰的主线', '準備一條清晰的主線', 'Finding a clear throughline', '話を通す一本の筋を探しています'],
      ['把容易混淆的事分开', '把容易混淆的事分開', 'Separating things that are easy to mix up', '混同しやすいことを分けています'],
      ['想想怎样答得不绕弯', '想想怎樣答得不繞彎', 'Trying for a direct answer', '遠回りせず答える方法を考えています'],
      ['找找问题里的关节', '找找問題裡的關節', 'Looking for the hinge of the question', '問いの急所を探しています'],
      ['在细节里找方向', '在細節裡找方向', 'Taking a cue from the details', '細部を手がかりに考えています'],
      ['琢磨一句话能讲多清楚', '琢磨一句話能講多清楚', 'Seeing what one sentence could explain', '一文でどこまで伝えられるか考えています'],
      ['把题目放平了再看', '把題目放平了再看', 'Taking a step back from the question', '問いから少し引いて見直しています'],
      ['从要回答的那一条想起', '從要回答的那一條想起', 'Starting with what was actually asked', '聞かれたことから考え始めています'],
      ['想想要不要分成两段', '想想要不要分成兩段', 'Considering whether to split the answer in two', '答えを二段に分けるか考えています'],
      ['先想读到这里的人会疑惑什么', '先想讀到這裡的人會疑惑什麼', 'Thinking about what a reader might ask next', '読む人が次に疑問に思うことを考えています'],
    ],
    night: [
      ['夜航一小段', '夜航一小段', 'A short swim through the night', '夜の海を少し泳ぎます'],
      ['悄悄想，不吵海面', '悄悄想，不吵海面', 'Thinking without disturbing the water', '水面を騒がせず、そっと考えています'],
      ['借一点月光理思路', '借一點月光理思路', 'Borrowing a little moonlight to think', '月明かりを借りて考えています'],
      ['夜深了，思绪还在游', '夜深了，思緒還在游', 'Late night, and the thoughts are still swimming', '夜更けも考えごとは泳いでいます'],
      ['把浪声调小', '把浪聲調小', 'Turning down the sound of the waves', '波の音を少し小さく'],
      ['夜里也留一盏灯', '夜裡也留一盞燈', 'Keeping a light on after midnight', '真夜中も明かりをひとつ'],
      ['夜色安静，问题慢慢想', '夜色安靜，問題慢慢想', 'A quiet night for working through a question', '静かな夜に、問いをゆっくり考えています'],
      ['鲸鲸开了盏夜灯', '鯨鯨開了盞夜燈', 'The whale has a night-light on', 'クジラは常夜灯をつけました'],
      ['深夜这轮还在想', '深夜這輪還在想', 'Still thinking on the late shift', '夜更けのこの問い、まだ考えています'],
      ['星光下给思路转个弯', '星光下給思路轉個彎', 'Taking a turn under the stars', '星明かりの下で、考えの向きを変えています'],
      ['今晚的思路还醒着', '今晚的思路還醒著', 'These thoughts are still awake tonight', '今夜の考えごとは、まだ起きています'],
    ],
    'thinking-30s': [
      ['想了半分钟，还在梳理', '想了半分鐘，還在梳理', 'Half a minute in, still sorting things out', '30秒経過、まだ整理しています'],
      ['这轮的思路还没收拢', '這一輪的思路還沒收攏', 'The ideas are still coming together', '考えはまだまとまりきっていません'],
      ['还在斟酌怎样说清楚', '還在斟酌怎樣說清楚', 'Still considering how to say it clearly', '伝え方をまだ練っています'],
      ['再理一理前后顺序', '再理一理前後順序', 'Still working out what comes first', '話す順番をもう少し考えています'],
      ['还在收拢零散的思路', '還在收攏零散的思路', 'Gathering the remaining loose threads', '散らばった考えをまだまとめています'],
      ['先顾好容易漏掉的地方', '先顧好容易漏掉的地方', 'Giving easily missed points another look', '見落としやすい点をもう一度見ています'],
      ['还在找一句合适的开场', '還在找一句合適的開場', 'Still looking for the right opening line', 'ふさわしい書き出しをまだ探しています'],
      ['这题值得多绕半圈', '這題值得多繞半圈', 'This question merits another look', 'この問いをもう少し回り込んで見ています'],
      ['还在分辨哪些话该先说', '還在分辨哪些話該先說', 'Still deciding what to say first', '何から伝えるか、まだ考えています'],
      ['思绪还在水下打转', '思緒還在水下打轉', 'The thoughts are still circling underwater', '考えごとがまだ水の中を巡っています'],
    ],
    'thinking-1m': [
      ['过了一分钟，这轮还在想', '過了一分鐘，這一輪還在想', 'A minute in, and still thinking', '1分経過、まだ考えています'],
      ['这次多花点时间理头绪', '這次多花點時間理頭緒', 'Taking longer to untangle this one', 'この問いは整理に時間がかかっています'],
      ['还没想好怎么把话讲直', '還沒想好怎麼把話講直', 'Still looking for a direct explanation', 'もっとまっすぐ伝える方法を探しています'],
      ['几个角度还在比较', '幾個角度還在比較', 'Still comparing a few perspectives', 'いくつかの視点をまだ比べています'],
      ['这一段思考已经过了一分钟', '這一段思考已經過了一分鐘', 'This stretch of thinking has passed a minute', 'この思考は開始から1分を過ぎました'],
      ['主线还需要再理一遍', '主線還需要再理一遍', 'The main thread still needs work', '話の筋をもう一度整理しています'],
      ['还在拿捏解释的分寸', '還在拿捏解釋的分寸', 'Still deciding how much to explain', 'どこまで説明するか、まだ考えています'],
      ['试着把容易混淆的地方想透', '試著把容易混淆的地方想透', 'Working through the trickier distinctions', '混同しやすい点をもう少し考えています'],
      ['这趟思考游得有点远', '這趟思考游得有點遠', 'A longer swim for this train of thought', '今回の考えごとは少し遠泳です'],
      ['还在找最有用的切入点', '還在找最有用的切入點', 'Still looking for the best approach', 'どこから手をつけるか、まだ考えています'],
    ],
    'thinking-5m': [
      ['已思考五分钟，仍未结束', '已思考五分鐘，仍未結束', 'Five minutes in, still thinking', '思考開始から5分、まだ続いています'],
      ['这轮耗时较长，仍在思考', '這一輪耗時較長，仍在思考', 'This is a long turn; thinking continues', '時間のかかる問いです。まだ考えています'],
      ['还没从这段深水里浮上来', '還沒從這段深水裡浮上來', 'Still in the deeper waters of this question', 'まだ問いの深いところを泳いでいます'],
      ['继续琢磨怎么讲得简明', '繼續琢磨怎麼講得簡明', 'Still working on a concise explanation', '簡潔な伝え方を引き続き考えています'],
      ['这回得多留些时间', '這回得多留些時間', 'This one needs more time', 'この問いにはもう少し時間が必要です'],
      ['思路还没到能落笔的时候', '思路還沒到能落筆的時候', 'The thoughts aren’t ready to write yet', 'まだ書き出せるほど考えがまとまっていません'],
      ['这一趟还在深水区', '這一趟還在深水區', 'This swim is still in deep water', 'もう少し深場を泳いでいます'],
      ['还有几个关键点在斟酌', '還有幾個關鍵點在斟酌', 'Still weighing a few key points', 'いくつかの要点をまだ見比べています'],
      ['这题还在慢慢理', '這題還在慢慢理', 'Still taking this question piece by piece', 'この問いを少しずつ考え続けています'],
      ['思考迟迟没收尾', '思考遲遲沒收尾', 'Still working through a long train of thought', '考えがまだまとまりません'],
    ],
    writing: [
      ['回复已经起笔', '回覆已經起筆', 'The reply is taking shape', '返信を書き始めました'],
      ['一字一句写下去', '一字一句寫下去', 'Writing a sentence at a time', '一文ずつ書き進めています'],
      ['把想法写成几句话', '把想法寫成幾句話', 'Putting the ideas into words', '考えをいくつかの文にしています'],
      ['这行字正在往前走', '這行字正在往前走', 'This line is moving along', 'この行を書き進めています'],
      ['让句子接着句子', '讓句子接著句子', 'Linking one sentence to the next', '文を一つずつつないでいます'],
      ['回复还在往外冒字', '回覆還在往外冒字', 'Words are still bubbling up', '返信の文字がぽこぽこ出ています'],
      ['边写边理顺句子', '邊寫邊理順句子', 'Smoothing out the sentences as I go', '書きながら文を整えています'],
      ['把重点写进回复', '把重點寫進回覆', 'Writing the main point into the reply', '要点を返信に書き込んでいます'],
      ['接着把这一段写完', '接著把這一段寫完', 'Working through this paragraph', 'この段落を書き進めています'],
      ['想法正落到屏幕上', '想法正落到螢幕上', 'The ideas are making it onto the screen', '考えが画面の上で言葉になっています'],
      ['回复正在逐行展开', '回覆正在逐行展開', 'The reply is unfolding line by line', '返信が一行ずつ続いています'],
      ['一边措辞，一边往下写', '一邊措辭，一邊往下寫', 'Choosing words while writing on', '言葉を選びながら書き進めています'],
      ['把这一句写清楚', '把這一句寫清楚', 'Making this sentence clear', 'この一文をわかりやすく書いています'],
      ['沿着这一句继续写', '沿著這一句繼續寫', 'Continuing from this sentence', 'この一文から先を書き続けています'],
    ],
    retry: [
      ['等下一次尝试', '等下一次嘗試', 'Waiting for the next attempt', '次の試行を待っています'],
      ['间隔一会儿再试', '間隔一會兒再試', 'Pausing before trying again', '間をおいてから再試行します'],
      ['重试前先等一等', '重試前先等一等', 'Holding before the retry', '再試行までもう少し待っています'],
    ],
    'rate-limit': [
      ['请求频率受限，等待重试', '請求頻率受限，等待重試', 'Rate limited; waiting to retry', '頻度制限のため再試行待ち'],
      ['触发限流，暂缓下一次请求', '觸發限流，暫緩下一次請求', 'Pausing the next request after a rate limit', '頻度制限がかかり、次のリクエストを待っています'],
      ['限流中，稍后再尝试', '限流中，稍後再嘗試', 'Waiting out the rate limit', '頻度制限が解けるのを待っています'],
    ],
    compaction: [
      ['把上下文整理成短记', '把上下文整理成短記', 'Condensing the context into notes', '文脈を短いメモにまとめています'],
      ['给后面的对话腾点空间', '給後面的對話騰點空間', 'Making room for the rest of the conversation', 'この先の会話のために余白を作っています'],
      ['把之前的内容收短一些', '把之前的內容收短一些', 'Shortening the earlier context', 'これまでの文脈を短くしています'],
      ['正在整理上下文要点', '正在整理上下文要點', 'Picking out the key points in context', '文脈の要点を整理しています'],
      ['给这轮留一个简短的提要', '給這一輪留一個簡短的提要', 'Making a brief summary for this turn', '今回のやり取りを短くまとめています'],
    ],
    weekend: [
      ['周末好，先想想这一问', '週末好，先想想這一問', 'Happy weekend. Let’s think this through', 'よい週末を。まずはこの問いを考えます'],
      ['周末水面，冒个泡', '週末水面，冒個泡', 'A weekend bubble from the water', '週末の水面に、泡ひとつ'],
      ['周末的第一圈波纹', '週末的第一圈波紋', 'The first ripple of a weekend thought', '週末の考えごと、最初の波紋'],
      ['周末也留一点好奇心', '週末也留一點好奇心', 'A little curiosity for the weekend', '週末にも、小さな好奇心を'],
      ['周末，给这个问题留一席', '週末，給這個問題留一席', 'Making space for this weekend question', '週末のひと席を、この問いに'],
      ['一条周末问候从水面路过', '一條週末問候從水面路過', 'A weekend hello drifting by', '水面を流れる週末のあいさつ'],
      ['周末先挥挥鳍', '週末先揮揮鰭', 'A fin wave for the weekend', '週末のごあいさつに、ひれをひと振り'],
      ['周末的思路慢慢浮上来', '週末的思路慢慢浮上來', 'Weekend thoughts float to the surface', '週末の考えがゆっくり浮かんできます'],
      ['愿你周末有一点空闲', '願你週末有一點空閒', 'Hope your weekend has a moment to spare', '週末に少しのんびりできますように'],
    ],
    rare: [
      ['今天这串泡泡排成了省略号', '今天這串泡泡排成了省略號', 'The bubbles have lined up into an ellipsis', '泡が並んで三点リーダーになりました'],
      ['脑海里有一只逆泳的逗号', '腦海裡有一隻逆泳的逗號', 'A comma is swimming upstream in my thoughts', '考えの中で読点が逆泳ぎしています'],
      ['思路拐弯时记得打鳍', '思路拐彎時記得打鰭', 'Remember to signal with a fin before turning', '考えが曲がるときは、ひれで合図'],
      ['借问号当一次小鱼钩', '借問號當一次小魚鉤', 'Borrowing a question mark as a fishhook', '疑問符を小さな釣り針に借ります'],
      ['深海的标点都是防水的', '深海的標點都是防水的', 'Punctuation is waterproof in the deep sea', '深海の句読点は、どれも防水です'],
      ['这一拍送给路过的海星', '這一拍送給路過的海星', 'This beat goes out to a passing starfish', 'このひと呼吸は、通りすがりのヒトデへ'],
      ['先替句号晾一晾尾巴', '先替句號晾一晾尾巴', 'Letting the full stop dry its tail', '句点のしっぽを少し乾かしています'],
      ['今天的括号像一双贝壳', '今天的括號像一雙貝殼', 'Today’s brackets look like a pair of shells', '今日の括弧は貝殻のようです'],
      ['冒个泡，不算标点', '冒個泡，不算標點', 'A bubble doesn’t count as punctuation', '泡ひとつは、句読点に数えません'],
      ['一枚顿号在浪尖冲浪', '一枚頓號在浪尖衝浪', 'A little comma is surfing a wave', '小さな読点が波に乗っています'],
      ['思路潜水，字还在岸上', '思路潛水，字還在岸上', 'Thoughts dive while the words stay ashore', '考えは潜り、文字は岸で待っています'],
      ['给这串泡泡留一个空格', '給這串泡泡留一個空格', 'Leaving a little space between the bubbles', '泡の列に空白をひとつ残します'],
    ],
  };
  POOLS['thinking-night'] = [...POOLS.thinking, ...POOLS.night];

  const HOLIDAYS = {
    '01-01': ['新年好，今日从一问开始', '新年好，今日從一問開始', 'Happy New Year. Starting with a question', 'あけましておめでとうございます。まずはこの問いから'],
    '02-14': ['情人节，送你一颗小小的心', '情人節，送你一顆小小的心', 'A little heart for Valentine’s Day', 'バレンタインに、小さなハートを'],
    '03-14': ['白色情人节，回赠一声问候', '白色情人節，回贈一聲問候', 'A little hello in return for White Day', 'ホワイトデーに、ささやかなお返しのごあいさつ'],
    '04-01': ['愚人节，这句问候是真的', '愚人節，這句問候是真的', 'April Fools’ Day. This hello is real', 'エイプリルフールですが、このあいさつは本物です'],
    '05-01': ['劳动节，愿你有空歇一歇', '勞動節，願你有空歇一歇', 'Happy May Day. Hope you get a breather', 'メーデー、ひと息つけますように'],
    '06-01': ['儿童节，给好奇心放个假', '兒童節，給好奇心放個假', 'A day off for curiosity on Children’s Day', '国際子どもの日。好奇心にもお休みを'],
    '10-24': ['程序员节，给写代码的人留个气泡', '程式設計師節，給寫程式的人留個氣泡', 'A bubble for everyone who codes today', '10月24日、コードを書く人に泡をひとつ'],
    '10-31': ['万圣夜，是气泡不是鬼影', '萬聖夜，是氣泡不是鬼影', 'Happy Halloween. Just bubbles, no ghosts', 'ハロウィーン。おばけではなく泡です'],
    '12-24': ['平安夜，送来一个安静的气泡', '平安夜，送來一個安靜的氣泡', 'A quiet bubble for Christmas Eve', 'クリスマスイブに、静かな泡をひとつ'],
    '12-25': ['圣诞快乐，愿今天暖一点', '聖誕快樂，願今天暖一點', 'Merry Christmas. Hope your day feels warm', 'メリークリスマス。暖かい一日になりますように'],
    '12-31': ['今年最后一天，留一句问候', '今年最後一天，留一句問候', 'A hello on the last day of the year', '今年最後の日に、ごあいさつを'],
  };

  const LUNAR_NEW_YEAR = [
    ['{animal}年初一，鲸鲸拜年啦', '{animal}年初一，鯨鯨拜年啦', 'Happy Lunar New Year of the {animal}!', '旧正月元日、{animal}年おめでとうございます'],
    ['{animal}年初二，再送一个好彩头', '{animal}年初二，再送一個好彩頭', 'A little luck on day two of the {animal} year', '{animal}年の旧正月二日目に、小さな福を'],
    ['{animal}年初三，慢一点也挺好', '{animal}年初三，慢一點也挺好', 'Day three of the {animal} year. Take it easy', '{animal}年の旧正月三日目、のんびりいきましょう'],
    ['{animal}年初四，愿好事慢慢来', '{animal}年初四，願好事慢慢來', 'Wishing for good things on day four of the {animal} year', '{animal}年の旧正月四日目、よいことが訪れますように'],
    ['{animal}年初五，接个喜气泡泡', '{animal}年初五，接個喜氣泡泡', 'A lucky bubble on day five of the {animal} year', '{animal}年の旧正月五日目、福の泡をひとつ'],
    ['{animal}年初六，愿这一程顺意', '{animal}年初六，願這一程順意', 'Smooth sailing on day six of the {animal} year', '{animal}年の旧正月六日目、順風を願って'],
    ['{animal}年初七，送你一声祝好', '{animal}年初七，送你一聲祝好', 'Warm wishes on day seven of the {animal} year', '{animal}年の旧正月七日目に、よい日を願って'],
  ];

  const ZODIAC = [
    ['鼠', '鼠', 'Rat', '子'], ['牛', '牛', 'Ox', '丑'], ['虎', '虎', 'Tiger', '寅'],
    ['兔', '兔', 'Rabbit', '卯'], ['龙', '龍', 'Dragon', '辰'], ['蛇', '蛇', 'Snake', '巳'],
    ['马', '馬', 'Horse', '午'], ['羊', '羊', 'Goat', '未'], ['猴', '猴', 'Monkey', '申'],
    ['鸡', '雞', 'Rooster', '酉'], ['狗', '狗', 'Dog', '戌'], ['猪', '豬', 'Pig', '亥'],
  ];

  const TOOL_COUNTS = {
    5: ['本轮工具调用已到 5 次', '本輪工具呼叫已達 5 次', '5 tool calls this turn', '今回のツール呼び出しは5回'],
    10: ['这一轮记下了 10 次工具调用', '這一輪記下了 10 次工具呼叫', '10 tool calls logged this turn', '今回のツール呼び出しは10回'],
    20: ['工具调用第 20 次，本轮继续', '工具呼叫第 20 次，本輪繼續', '20 calls to tools; the turn continues', 'ツール呼び出しが20回、やり取りは継続中'],
    50: ['本轮工具调用已累计 50 次', '本輪工具呼叫已累計 50 次', '50 tool calls so far this turn', '今回のツール呼び出しは累計50回'],
  };

  const TOOL_RESULTS = {
    test: ['上次测试报告通过', '上次測試回報通過', 'The last test run reported success', '直前のテストは成功と報告されました'],
    commit: ['上次提交命令成功结束', '上次提交命令成功結束', 'The last commit command succeeded', '直前のコミットコマンドは成功しました'],
    push: ['上次推送命令成功结束', '上次推送命令成功結束', 'The last push command succeeded', '直前のプッシュコマンドは成功しました'],
    install: ['上次安装命令成功结束', '上次安裝命令成功結束', 'The last install command succeeded', '直前のインストールコマンドは成功しました'],
    testFailed: ['上次测试报告失败', '上次測試回報失敗', 'The last test run reported failure', '直前のテストは失敗と報告されました'],
    failed: ['上次工具调用报告失败', '上次工具呼叫回報失敗', 'The last tool call reported failure', '直前のツール呼び出しは失敗と報告されました'],
  };

  const REMINDERS = {
    'long-10m': ['本轮已持续 10 分钟', '本輪已持續 10 分鐘', 'This turn has been running for 10 minutes', 'このやり取りは開始から10分が経過しました'],
    'long-30m': ['这轮已到半小时，仍未结束', '這一輪已到半小時，仍未結束', 'Half an hour in, and the turn is still open', '開始から30分、まだ終了していません'],
    'long-hour': ['本轮已持续 {hours} 小时', '本輪已持續 {hours} 小時', 'Still on this turn · {hours} h elapsed', 'このやり取りは開始から{hours}時間が経過しました'],
  };

  function languageIndex(locale) {
    if (locale === 'zh-CN') return 0;
    if (locale === 'zh-Hant') return 1;
    if (locale === 'en') return 2;
    if (locale === 'ja') return 3;
    if (typeof locale !== 'string') return 0;
    try {
      const { language, script, region } = new Intl.Locale(locale);
      if (language === 'en') return 2;
      if (language === 'ja') return 3;
      if (language === 'zh' || language === 'yue') {
        if (script === 'Hans') return 0;
        if (script === 'Hant' || ['TW', 'HK', 'MO'].includes(region) || (language === 'yue' && !region)) return 1;
      }
    } catch { /* Invalid language tag. */ }
    return 0;
  }

  const MAX_DATE_MS = 8_640_000_000_000_000;
  function timestamp(value) {
    return Number.isFinite(value) && Math.abs(value) <= MAX_DATE_MS ? Math.trunc(value) : null;
  }

  // A fixed-size cache of formatters only; selection has no history or random state.
  const zoneFormatters = new Map();
  function formatters(zone) {
    const key = typeof zone === 'string' ? zone : DEFAULT_ZONE;
    if (zoneFormatters.has(key)) return zoneFormatters.get(key);
    let civil;
    try {
      civil = new Intl.DateTimeFormat('en-US', {
        calendar: 'gregory', numberingSystem: 'latn', timeZone: key,
        month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23',
      });
    } catch (error) {
      if (key !== DEFAULT_ZONE && error instanceof RangeError) return formatters(DEFAULT_ZONE);
      throw error;
    }
    let lunar;
    try {
      lunar = new Intl.DateTimeFormat('en-US', {
        calendar: 'chinese', numberingSystem: 'latn', timeZone: key,
        year: 'numeric', month: 'numeric', day: 'numeric',
      });
      if (lunar.resolvedOptions().calendar !== 'chinese') lunar = null;
    } catch { /* Civil calendar and the rest of the feature still work. */ }
    const pair = { civil, lunar };
    if (zoneFormatters.size === 8) zoneFormatters.delete(zoneFormatters.keys().next().value);
    zoneFormatters.set(key, pair);
    return pair;
  }

  function calendarParts(formatter, at) {
    const parts = {};
    if (formatter && at !== null && Math.abs(at) <= MAX_DATE_MS) {
      for (const part of formatter.formatToParts(at)) parts[part.type] = part.value;
    }
    return parts;
  }

  function foldClock(value) {
    // Include both halves of epoch milliseconds, not just the low 32 bits.
    return value ^ Math.imul(Math.floor(value / 0x1_0000_0000), 0x27d4eb2d);
  }

  function hash32(value) {
    let h = value >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function animationLevel(phase, cps, rateLimited) {
    if (['approval', 'question', 'stopping'].includes(phase) || (phase === 'retry' && rateLimited === true)) return 0;
    if (!FLOW_PHASES.has(phase) || !Number.isFinite(cps) || cps <= 0) return 1;
    if (cps < 8) return 2;
    if (cps < 24) return 3;
    return 4;
  }

  const ONE_LINE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
  const RISKY_NARRATION = [
    /[@<>`\\/]|%[a-f\d]{2}|&(?:#\d+|#x[a-f\d]+|[a-z]{2,15});/iu,
    /\b(?:mailto|tel|sms|data|blob|javascript|file|https?|ftp|ssh):/iu,
    /(?<![\p{L}\p{N}-])(?:[\p{L}\p{N}-]{1,63}\.)+(?:xn--[a-z\d-]{2,59}|\p{L}{2,63})(?![\p{L}\p{N}-])/iu,
    /(?<!\d)(?:\d{1,3}\.){3}\d{1,3}(?!\d)|::[a-f\d]|\b[a-f\d]{1,4}:[a-f\d]{1,4}:/iu,
    /(?:\p{Nd}[\p{Zs}().+\p{Pd}]*){6}\p{Nd}/u,
    /\b\d{1,6} +(?:[a-z][a-z'-]* +){1,5}(?:street|st|road|rd|avenue|ave|boulevard|blvd|drive|lane|ln|court|way|place)\b/iu,
    /\b(?:gh[opsur]_|sk-|xox[bpas]-)[a-z\d_-]{8,}|\b(?=[a-z\d_-]{24,}\b)(?=[a-z\d_-]*\d)[a-z][a-z\d_-]{23,}\b/iu,
    /\b(?:bearer\s+\S|my name is\b|(?:password|passphrase|(?:api|access|private)[ _-]?key|(?:access|refresh)[ _-]?token|token|secret|e-?mail|phone(?:\s+number)?|ssn|address|username|full name|date of birth|credit card)\s*(?:[:=]|\bis\b))/iu,
    /(?:密码|密碼|口令|令牌|憑證|凭证|密钥|金鑰|手机号|手機號|电话号码|電話號碼|邮箱|郵箱|住址|证件号|證件號|身份证|身分證|姓名|パスワード|電話番号|メールアドレス|氏名|住所)\s*[:=是为為]/u,
  ];
  const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Emoji_Presentation}\u2e80-\u303f\ufe0f\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/u;
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('und', { granularity: 'grapheme' }) : null;

  function firstSentence(text) {
    for (const { 0: end, index } of text.matchAll(/[\p{Sentence_Terminal}…]+["”’」』）》】]*/gu)) {
      const next = index + end.length;
      if ((end === '.' || end === '．') && /\p{Nd}/u.test(text[index - 1] ?? '') && /\p{Nd}/u.test(text[next] ?? '')) continue;
      return text.slice(0, next);
    }
    return text;
  }

  function fitNarration(text) {
    const units = segmenter
      ? Array.from(segmenter.segment(text), entry => entry.segment)
      : text.match(/\P{M}\p{M}*|\p{M}+/gu) ?? [];
    let width = 0;
    let prefix = '';
    for (const unit of units) {
      width += /^\p{M}+$/u.test(unit) ? 0 : WIDE.test(unit) ? 2 : 1;
      if (width <= 79) prefix += unit;
      else if (width > 80) return `${prefix.trimEnd()}…`;
    }
    return text;
  }

  function publicNarration(value) {
    // The caller must already have approved this exact public string. The marker
    // and conservative shape checks do NOT make arbitrary prose safe to publish.
    if (typeof value !== 'string' || value.length > 1024 || !value.startsWith('⏵') || ONE_LINE.test(value)) return '';
    const text = value.slice(1).replace(/\p{Zs}+/gu, ' ').trim();
    // IDNA permits the ideographic dot too. Preserve it as a sentence ending
    // in CJK copy unless it is between ASCII host-label characters.
    const normalized = text.normalize('NFKC').replace(/(?<=[a-z\d-])。(?=[a-z\d-])/gi, '.');
    if (!/\p{L}/u.test(text) || text.includes('⏵') || RISKY_NARRATION.some(pattern => pattern.test(normalized))) return '';
    const sentence = firstSentence(text);
    return /\p{L}/u.test(sentence) ? fitNarration(sentence) : '';
  }

  const TOOL_KINDS = new Set(['test', 'commit', 'push', 'install', 'other']);
  function firstSlotEgg(activity, phase, at, timeZone, lang, seed) {
    // Tool counts can come from the public phase stream. Result copy requires an
    // explicit, immediately preceding tool result; never infer one from a phase.
    if (MILESTONES.has(activity.toolCount)) {
      return { detail: 'tool-milestone', text: TOOL_COUNTS[activity.toolCount][lang] };
    }
    const tool = activity.lastTool;
    if (tool && TOOL_KINDS.has(tool.kind) && typeof tool.ok === 'boolean') {
      const result = tool.ok ? TOOL_RESULTS[tool.kind] : TOOL_RESULTS[tool.kind === 'test' ? 'testFailed' : 'failed'];
      if (result) return { detail: 'after-tool', text: result[lang] };
    }
    if (phase !== 'thinking' || activity.firstThinking !== true || at === null) return null;

    const { civil, lunar } = formatters(timeZone);
    const moon = calendarParts(lunar, at);
    const day = Number(moon.day);
    const year = Number(moon.relatedYear);
    if (moon.month === '1' && day >= 1 && day <= LUNAR_NEW_YEAR.length && Number.isInteger(year)) {
      const sign = ((year - 4) % 12 + 12) % 12; // 4 CE starts a Rat year.
      return { detail: 'lunar-new-year', text: LUNAR_NEW_YEAR[day - 1][lang].replace('{animal}', ZODIAC[sign][lang]) };
    }

    const { month, day: civilDay, weekday } = calendarParts(civil, at);
    const holiday = HOLIDAYS[`${month}-${civilDay}`];
    if (holiday) return { detail: 'holiday', text: holiday[lang] };
    // On dates without a holiday, use the 1-in-150 seed gate even on weekends.
    if (seed % 150 === 0) return { detail: 'rare', text: POOLS.rare[hash32(seed ^ 0xa511e9b3) % POOLS.rare.length][lang] };
    if (weekday === 'Sat' || weekday === 'Sun') return { detail: 'weekend', text: POOLS.weekend[seed % POOLS.weekend.length][lang] };
    return null;
  }

  function longTurn(turnAge, lang) {
    // A reminder occupies the first phase-aligned slot whose starting turn age
    // falls in [milestone, milestone + 4s). Missed or masked reminders don't queue.
    if (turnAge >= HOUR_MS && turnAge % HOUR_MS < SLOT_MS) {
      const detail = 'long-hour';
      return { detail, text: REMINDERS[detail][lang].replace('{hours}', Math.floor(turnAge / HOUR_MS)) };
    }
    if (turnAge >= 30 * MINUTE_MS && turnAge < 30 * MINUTE_MS + SLOT_MS) {
      return { detail: 'long-30m', text: REMINDERS['long-30m'][lang] };
    }
    if (turnAge >= 10 * MINUTE_MS && turnAge < 10 * MINUTE_MS + SLOT_MS) {
      return { detail: 'long-10m', text: REMINDERS['long-10m'][lang] };
    }
    return null;
  }

  function rotationKey(activity, phase, phaseAge, at, timeZone) {
    if (phase === 'retry' && activity.rateLimited === true) return 'rate-limit';
    if (phase !== 'thinking') return phase;
    // Thinking tiers measure time in this phase, not time spent waiting or writing.
    if (phaseAge >= 5 * MINUTE_MS) return 'thinking-5m';
    if (phaseAge >= MINUTE_MS) return 'thinking-1m';
    if (phaseAge >= 30_000) return 'thinking-30s';
    if (at !== null) {
      const { hour } = calendarParts(formatters(timeZone).civil, at);
      if (Number(hour) < 6) return 'thinking-night';
    }
    return 'thinking';
  }

  function chooseText(plan, slot, seed, lang, avoid = []) {
    if (plan.text !== undefined) return plan.text;
    const pool = POOLS[plan.detail];
    const start = hash32(seed + Math.imul(foldClock(slot), 0x9e3779b9)) % pool.length;
    for (let i = 0; i < pool.length; i++) {
      const text = pool[(start + i) % pool.length][lang];
      if (!avoid.includes(text)) return text;
    }
    return pool[start][lang];
  }

  /**
   * Input times and `now` are epoch milliseconds. elapsedMs is the total turn
   * age; slot and phaseElapsedMs reset at the phase start. No timestamps means
   * slot 0 without time-based copy. `active` means a non-idle public phase;
   * Waiting, tool, skill and flow phases without speed use level 1; input waits and stopping use level 0.
   * Speed levels 2/3/4 require positive cps in thinking or writing (<8/<24/24+).
   *
   * `label` and `text` are plain text. Idle, approval, question and stopping
   * are label-only (`source: none`); tool and skill have fixed subtitles.
   * For rotating phases the order is eligible public narration > slot-0 egg
   * > long-turn reminder > rotation. Writing never uses streamed text.
   * Slot-0 eggs: milestone > prior result > lunar > fixed date > rare > weekend;
   * the last four require `firstThinking: true` in thinking. Keep public phase
   * signals constant within a slot if the text must also remain constant there.
   */
  function describe(activity = {}, { now = Date.now(), locale = 'zh-CN', timeZone = DEFAULT_ZONE } = {}) {
    activity = activity ?? {};
    const phase = typeof activity.phase === 'string' && Object.hasOwn(LABELS, activity.phase) ? activity.phase : 'idle';
    const lang = languageIndex(locale);
    const active = phase !== 'idle';
    const clock = timestamp(now) ?? Date.now();
    const phaseStart = timestamp(activity.phaseStartedAt);
    const turnAt = timestamp(activity.turnStartedAt) ?? phaseStart;
    const phaseAt = turnAt === null ? null : Math.max(turnAt, phaseStart ?? turnAt);
    const elapsedMs = active && turnAt !== null ? Math.max(0, clock - turnAt) : 0;
    const phaseElapsedMs = active && phaseAt !== null ? Math.max(0, clock - phaseAt) : 0;
    const slot = Math.floor(phaseElapsedMs / SLOT_MS);
    const base = {
      label: LABELS[phase][lang], text: '', source: 'none', slot, elapsedMs,
      level: animationLevel(phase, activity.cps, activity.rateLimited), active, phase, phaseElapsedMs, detail: null,
    };
    if (Object.hasOwn(FIXED_LINES, phase)) return { ...base, text: FIXED_LINES[phase][lang], source: 'fixed' };
    if (!ROTATING_PHASES.has(phase)) return base;

    // The relay only enters writing after answer text starts. No speed sample
    // is required, and neither the reply nor model narration is subtitle copy.
    const narration = phase === 'writing' ? '' : publicNarration(activity.narration);
    if (narration) return { ...base, text: narration, source: 'narration' };

    const seed = hash32(foldClock(turnAt ?? 0) + Math.imul(foldClock(phaseAt ?? 0), 0x9e3779b9));
    function planFor(index) {
      const phaseAge = index * SLOT_MS;
      const at = phaseAt === null || phaseAt > clock ? null : phaseAt + phaseAge;
      if (index === 0) {
        const egg = firstSlotEgg(activity, phase, at, timeZone, lang, seed);
        if (egg) return { ...egg, source: 'egg' };
      }
      const reminder = at === null ? null : longTurn(at - turnAt, lang);
      if (reminder) return { ...reminder, source: 'reminder' };
      return { detail: rotationKey(activity, phase, phaseAge, at, timeZone), source: 'rotation' };
    }

    const plan = planFor(slot);
    let avoid;
    if (plan.source === 'rotation' && slot % 2 === 1) {
      // The two even slots can be resolved independently. Compare rendered
      // localized text (including eggs/reminders), not pool indices or keys.
      avoid = [slot - 1, slot + 1].map(index => chooseText(planFor(index), index, seed, lang));
    }
    return { ...base, source: plan.source, detail: plan.detail, text: chooseText(plan, slot, seed, lang, avoid) };
  }

  return Object.freeze({ describe });
});
