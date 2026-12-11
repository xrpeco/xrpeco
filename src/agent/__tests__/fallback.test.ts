import { expect, test } from 'vite-plus/test';
import { donationCall, fallbackCalls } from '../fallback.ts';

const account = 'rN7n7otQDd6FczFgLdSqtcsAUxDkw6fzRH';
const names = (calls: ReadonlyArray<{ name: string }>) => calls.map((call) => call.name);

test('fallback: a question that names its own tool gets that tool', () => {
  const hash = 'B'.repeat(64);

  expect(fallbackCalls(`この取引は何？ https://xrp.eco/tx/${hash}`)).toEqual([
    { arguments: { tx: hash }, name: 'explain_tx' },
  ]);

  expect(fallbackCalls('手数料はいくら？')).toEqual([
    { arguments: { topic: 'fees' }, name: 'app_guide' },
  ]);

  expect(fallbackCalls('圏外での払い方は？')).toEqual([
    { arguments: { topic: 'offline_pay' }, name: 'app_guide' },
  ]);

  expect(fallbackCalls('寄付できる募金箱は？')).toEqual([]);
});

test('fallback: a question that asks for two things gets both, shelters by location when shared', () => {
  const question = '地震のあと、近くの避難所と、家族に無事を伝える方法を知りたい';

  expect(fallbackCalls(question)).toEqual([
    { arguments: { topic: 'safety_report' }, name: 'app_guide' },
    { arguments: { topic: 'shelter_map' }, name: 'app_guide' },
  ]);

  const location = { lat: 35.69, lng: 139.7 };

  expect(fallbackCalls(question, { location })[1]).toEqual({
    arguments: location,
    name: 'shelters_near',
  });
});

test('fallback: alerts only when nothing more specific was asked, with the screen’s prefecture', () => {
  expect(fallbackCalls('今の地震情報は？', { prefecture: '熊本県' })).toEqual([
    { arguments: { prefecture: '熊本県' }, name: 'latest_alerts' },
  ]);

  expect(fallbackCalls('津波警報は？')).toEqual([{ arguments: {}, name: 'latest_alerts' }]);
});

test('fallback: a pledge question gets the guide and the 備え boxes of the prefecture it names', () => {
  expect(fallbackCalls('熊本の備え募金に1000円くらい預けたい')).toEqual([
    { arguments: { topic: 'sonae' }, name: 'app_guide' },
    { arguments: { kind: 'SONAE', prefecture: '熊本県' }, name: 'find_campaigns' },
  ]);

  expect(names(fallbackCalls('備え募金を預けるには？'))).toEqual(['app_guide', 'find_campaigns']);
});

test('fallback: "did my gift arrive?" reads the visitor’s gifts, or says how to check without a wallet', () => {
  expect(fallbackCalls('先月の寄付はちゃんと届いた？', { account })).toEqual([
    { arguments: { account }, name: 'my_gifts' },
  ]);

  expect(fallbackCalls('私のお金はどこへ？', { account })[0]?.name).toBe('my_gifts');

  expect(fallbackCalls('先月の寄付はちゃんと届いた？')).toEqual([
    { arguments: { topic: 'verify_gift' }, name: 'app_guide' },
  ]);

  // Asking where to donate is not asking about one's own gifts.
  expect(fallbackCalls('寄付先はどこ？', { account })).toEqual([]);
});

test('fallback: wanting to give RLUSD points to the box page, since the chat prepares XRP only', () => {
  expect(fallbackCalls('RLUSDで寄付したい')).toEqual([
    { arguments: { topic: 'rlusd_gift' }, name: 'app_guide' },
  ]);
});

const guideCall = (topic: string) => [{ arguments: { topic }, name: 'app_guide' }];

test.each([
  ['マッチング寄付って何？', 'matching'],
  ['千羽鶴はどうやって受け取るの？', 'senbazuru_receive'],
  ['返金ボーナスを受け取りたい', 'refund_bonus'],
  ['期限切れの給付はどう返還されるの？', 'relief_return'],
  ['What does EscrowCancel do?', 'relief_return'],
  ['毎月のリマインドを止めたい', 'monthly_reminder'],
  ['圏外での受け取り方は？', 'offline_receive'],
  ['私が受け取れるものは？', 'incoming'],
])('fallback: %s gets the %s guide', (prompt, topic) => {
  expect(fallbackCalls(prompt)).toEqual(guideCall(topic));
});

const found = (...boxes: Array<{ id: string; kind: string }>) => [
  { name: 'find_campaigns', result: boxes },
];

test('donationCall: one RELIEF box and an amount typed in XRP prepare that gift', () => {
  const amakusa = { id: 'amakusa-meals', kind: 'RELIEF' };

  expect(donationCall('天草の募金箱に 5 XRP 寄付したい', found(amakusa))).toEqual({
    arguments: { campaignId: 'amakusa-meals', xrp: '5' },
    name: 'prepare_donation',
  });
  expect(donationCall('天草に２．５ｘｒｐ寄付', found(amakusa))?.arguments).toEqual({
    campaignId: 'amakusa-meals',
    xrp: '2.5',
  });
  expect(
    donationCall('Donate 3 XRP to it', [{ name: 'get_campaign', result: amakusa }])?.arguments,
  ).toEqual({ campaignId: 'amakusa-meals', xrp: '3' });
});

test('donationCall: no gift without one RELIEF box, an XRP amount, or with one already prepared', () => {
  const relief = { id: 'a', kind: 'RELIEF' };

  expect(donationCall('天草の募金箱に 1000 円分寄付したい', found(relief))).toBeNull();
  expect(donationCall('5 XRP 寄付したい', found(relief, { id: 'b', kind: 'RELIEF' }))).toBeNull();
  expect(donationCall('5 XRP 寄付したい', found({ id: 's', kind: 'SONAE' }))).toBeNull();
  expect(donationCall('5 XRP 寄付したい', found())).toBeNull();
  expect(donationCall('手数料は 5 XRP もかかる？', found(relief))).toBeNull();
  expect(donationCall('天草に送った 5 XRP の寄付は届いた？', found(relief))).toBeNull();
  expect(
    donationCall('5 XRP 寄付したい', [...found(relief), { name: 'prepare_donation', result: {} }]),
  ).toBeNull();
});
