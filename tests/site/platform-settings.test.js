// Platform Settings: the two admin switches that hide Deals and Coupons from the site menus,
// and (further down) the Banner Ads sub page: three spot switches, eight numbers, and the
// safeguards that stop a change from hurting an ad that is already booked (feature 1017).
// A missing settings record reads as "everything shown"; only an admin can change them, and the
// public read (used by the frontend layout) reflects the change straight away.
import { createUser, createBannerAd, adDay } from '../helpers/factories.js';
import { api } from '../helpers/eventRequests.js';

const publicSettings = async () => (await api('get', '/api/settings')).body.settings;
const update = (user, body) => api('put', '/api/admin/platform-settings', user).send(body);

test('with nothing saved yet, Deals and Coupons both read as shown', async () => {
  const res = await api('get', '/api/settings');
  expect(res.status).toBe(200);
  expect(res.body.settings).toEqual({ showDeals: true, showCoupons: true });
});

test('an admin turns Deals off and back on; Coupons is untouched each time', async () => {
  const admin = await createUser({ role: 'admin' });

  const off = await update(admin, { showDeals: false });
  expect(off.status).toBe(200);
  expect(off.body.settings).toEqual({ showDeals: false, showCoupons: true });
  expect(await publicSettings()).toEqual({ showDeals: false, showCoupons: true });

  const read = await api('get', '/api/admin/platform-settings', admin);
  expect(read.status).toBe(200);
  expect(read.body.settings).toEqual({ showDeals: false, showCoupons: true });

  await update(admin, { showCoupons: false });
  expect(await publicSettings()).toEqual({ showDeals: false, showCoupons: false });

  await update(admin, { showDeals: true, showCoupons: true });
  expect(await publicSettings()).toEqual({ showDeals: true, showCoupons: true });
});

test('a regular user or a visitor cannot read or change the admin settings', async () => {
  const member = await createUser();

  expect((await update(member, { showDeals: false })).status).toBe(403);
  expect((await api('get', '/api/admin/platform-settings', member)).status).toBe(403);
  expect((await update(null, { showDeals: false })).status).toBe(401);
  expect(await publicSettings()).toEqual({ showDeals: true, showCoupons: true });
});

test('anything other than true/false, or no switch at all, is refused and changes nothing', async () => {
  const admin = await createUser({ role: 'admin' });

  const bad = await update(admin, { showDeals: 'no' });
  expect(bad.status).toBe(400);
  const empty = await update(admin, { somethingElse: true });
  expect(empty.status).toBe(400);
  expect(await publicSettings()).toEqual({ showDeals: true, showCoupons: true });
});

// ---- Banner Ads settings (feature 1017) ----

const BANNER = '/api/admin/platform-settings/banner-ads';
const RECOMMENDED = {
  nationalOn: false,
  localTopOn: false,
  inListOn: false,
  secondsPerAd: 5,
  localPlacesPerState: 3,
  nationalPlaces: 3,
  pictureMaxMb: 5,
  movingMaxMb: 5,
  flyerMaxMb: 10,
  tapVideoMaxSeconds: 60,
  tapVideoMaxMb: 40,
};
const readBanner = async (user) => (await api('get', BANNER, user)).body.settings;
const changeBanner = (user, body) => api('put', BANNER, user).send(body);

test('banner ads start with every spot switched off and the recommended numbers; Deals and Coupons are untouched', async () => {
  const admin = await createUser({ role: 'admin' });
  const res = await api('get', BANNER, admin);
  expect(res.status).toBe(200);
  expect(res.body.settings).toEqual(RECOMMENDED);
  expect(res.body.recommended).toEqual(RECOMMENDED);
  expect(res.body.numbers.secondsPerAd).toMatchObject({ recommended: 5, min: 3, max: 15 });
  expect(await publicSettings()).toEqual({ showDeals: true, showCoupons: true });
});

test('an admin changes a spot switch and a number; only an admin can read or change them', async () => {
  const admin = await createUser({ role: 'admin' });
  const member = await createUser();

  const res = await changeBanner(admin, { localTopOn: true, pictureMaxMb: 8 });
  expect(res.status).toBe(200);
  expect(res.body.settings).toEqual({ ...RECOMMENDED, localTopOn: true, pictureMaxMb: 8 });
  expect(await readBanner(admin)).toEqual({ ...RECOMMENDED, localTopOn: true, pictureMaxMb: 8 });

  // The two kinds of settings share one record without disturbing each other.
  await update(admin, { showDeals: false });
  expect(await readBanner(admin)).toEqual({ ...RECOMMENDED, localTopOn: true, pictureMaxMb: 8 });
  expect(await publicSettings()).toEqual({ showDeals: false, showCoupons: true });

  expect((await changeBanner(member, { localTopOn: false })).status).toBe(403);
  expect((await api('get', BANNER, member)).status).toBe(403);
  expect((await changeBanner(null, { localTopOn: false })).status).toBe(401);
  expect((await api('post', `${BANNER}/reset`, member).send({})).status).toBe(403);
});

test('a number outside its range, not a whole number, or nothing known at all is refused and changes nothing', async () => {
  const admin = await createUser({ role: 'admin' });
  const refused = async (body, words) => {
    const res = await changeBanner(admin, body);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(words);
  };

  await refused({ secondsPerAd: 2 }, /Seconds each ad stays on screen must be a whole number from 3 to 15/);
  await refused({ secondsPerAd: 16 }, /from 3 to 15/);
  await refused({ secondsPerAd: 4.5 }, /whole number/);
  await refused({ localPlacesPerState: '3' }, /whole number/);
  await refused({ flyerMaxMb: 11 }, /from 1 to 10/);
  await refused({ tapVideoMaxMb: 101 }, /from 5 to 100/);
  await refused({ nationalOn: 'yes' }, /nationalOn must be true or false/);
  await refused({ somethingElse: 1 }, /Send at least one of/);
  await refused({ pictureMaxMb: 8, secondsPerAd: 99 }, /from 3 to 15/); // one bad value refuses the whole change
  expect(await readBanner(admin)).toEqual(RECOMMENDED);
});

test('places cannot be reduced below what is booked: the save is refused, naming the state and until when', async () => {
  const admin = await createUser({ role: 'admin' });
  // Victoria: three booked on the local top banner (two running, one for later that overlaps them).
  await createBannerAd({ startDate: adDay(-2), endDate: adDay(20) });
  await createBannerAd({ startDate: adDay(-2), endDate: adDay(25) });
  await createBannerAd({ startDate: adDay(5), endDate: adDay(12) });
  await createBannerAd({ states: ['NSW'] });

  const res = await changeBanner(admin, { localPlacesPerState: 2 });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('PLACES_BOOKED');
  expect(res.body.message).toMatch(
    /^Cannot reduce to 2 places\. Victoria has 3 ads booked on Local top banner until .+\. Wait for one to end, or pause one first\.$/
  );
  expect((await readBanner(admin)).localPlacesPerState).toBe(3);

  // The national strip has nothing booked, so its places can go down freely.
  expect((await changeBanner(admin, { nationalPlaces: 1 })).status).toBe(200);

  // Paused and ended ads hold no place.
  await createBannerAd({ states: ['QLD'], status: 'paused' });
  await createBannerAd({ states: ['QLD'], startDate: adDay(-9), endDate: adDay(-1) });
  expect((await changeBanner(admin, { localPlacesPerState: 2 })).status).toBe(409); // still Victoria
});

test('with one ad booked in a state, places can drop to one but never to fewer than are booked', async () => {
  const admin = await createUser({ role: 'admin' });
  await createBannerAd({ spot: 'IN_LIST' }); // the in-list box shares the "local places" number

  expect((await changeBanner(admin, { localPlacesPerState: 2 })).status).toBe(200);
  expect((await changeBanner(admin, { localPlacesPerState: 1 })).status).toBe(200);
  expect((await readBanner(admin)).localPlacesPerState).toBe(1);
});

test('a change that gives booked advertisers less asks "are you sure" first, and is saved once confirmed', async () => {
  const admin = await createUser({ role: 'admin' });

  // Nothing booked: no question asked.
  expect((await changeBanner(admin, { secondsPerAd: 4 })).status).toBe(200);
  expect((await changeBanner(admin, { secondsPerAd: 5 })).status).toBe(200);

  const movie = (seconds) => ({ url: 'https://res.cloudinary.com/demo/video/upload/v1/a.mp4', publicId: `v-${seconds}`, duration: seconds });
  const ad = await createBannerAd();
  await createBannerAd({
    states: ['NSW'],
    show: { kind: 'moving', desktop: { video: movie(5), picture: ad.show.desktop.picture }, phone: { video: movie(5), picture: ad.show.phone.picture } },
  });

  const asked = await changeBanner(admin, { secondsPerAd: 3 });
  expect(asked.status).toBe(409);
  expect(asked.body.code).toBe('CONFIRM_NEEDED');
  expect(asked.body.warnings).toEqual([
    '2 booked ads will stay on screen for 3 seconds each turn instead of 5.',
    '1 moving banner is longer than 3 seconds and will be cut short each turn. They keep running; new uploads must fit the new length.',
  ]);
  expect((await readBanner(admin)).secondsPerAd).toBe(5);

  const confirmed = await changeBanner(admin, { secondsPerAd: 3, confirm: true });
  expect(confirmed.status).toBe(200);
  expect(confirmed.body.settings.secondsPerAd).toBe(3);

  // More seconds takes nothing away; more places shrinks each booked ad's share once they are sold.
  expect((await changeBanner(admin, { secondsPerAd: 6 })).status).toBe(200);
  const more = await changeBanner(admin, { localPlacesPerState: 4 });
  expect(more.status).toBe(409);
  expect(more.body.warnings).toEqual([
    'Local top banner has booked ads. With 4 places instead of 3, each of them gets a smaller share of the screen time once the extra places are sold.',
  ]);
  expect((await changeBanner(admin, { localPlacesPerState: 4, confirm: true })).status).toBe(200);
});

test('a lower file limit never touches a saved ad', async () => {
  const admin = await createUser({ role: 'admin' });
  const ad = await createBannerAd(); // its pictures weigh 120 KB each
  const before = (await api('get', `/api/admin/bannerAds/ads/${ad.adId}`, admin)).body.ad;

  expect((await changeBanner(admin, { pictureMaxMb: 1, movingMaxMb: 1, flyerMaxMb: 1, tapVideoMaxMb: 5, tapVideoMaxSeconds: 10 })).status).toBe(200);
  const after = (await api('get', `/api/admin/bannerAds/ads/${ad.adId}`, admin)).body.ad;
  expect(after.label).toBe('running');
  expect(after.show).toEqual(before.show);
});

test('"Reset to recommended" puts the eight numbers back and leaves the three switches alone, with the same safeguards', async () => {
  const admin = await createUser({ role: 'admin' });
  await changeBanner(admin, { localTopOn: true, secondsPerAd: 8, pictureMaxMb: 2, localPlacesPerState: 5, tapVideoMaxMb: 80 });

  const reset = await api('post', `${BANNER}/reset`, admin).send({});
  expect(reset.status).toBe(200);
  expect(reset.body.settings).toEqual({ ...RECOMMENDED, localTopOn: true });

  // Five places, four of them booked in Victoria: a reset to three is refused.
  await changeBanner(admin, { localPlacesPerState: 5 });
  for (let i = 0; i < 4; i++) await createBannerAd();
  const refused = await api('post', `${BANNER}/reset`, admin).send({});
  expect(refused.status).toBe(409);
  expect(refused.body.code).toBe('PLACES_BOOKED');
  expect((await readBanner(admin)).localPlacesPerState).toBe(5);
});
