/**
 * 아고다(Agoda) 클락/앙헬레스 + 중부루손(팜팡가/타를락/잠발레스/바타안) 지역
 * 호텔 가격/사진을 주기적으로 받아와서 agoda-hotels.json 파일로 저장한다
 * (build-homepage-content.js와 같은 방식).
 *
 * 이 스크립트는 GitHub Actions 서버 안에서만 실행되고, API 키는
 * GitHub Secret(AGODA_SITE_ID, AGODA_API_KEY)에서만 읽어온다 —
 * 브라우저나 공개 저장소 어디에도 키 값이 그대로 노출되지 않는다.
 */

const fs = require('fs');
const path = require('path');

const OUTPUT_PATH = path.join(__dirname, '..', '..', 'agoda-hotels.json');

// 골프투어 손님들이 실제로 머무는 중부루손 권역 전체 커버
// — 각 지역명으로 agoda.com에서 검색해 확인한 city ID (2026-09-18)
// 아고다 고객지원팀은 city ID를 개별로 안 알려주므로(자체 확인 방식 안내),
// 검색 자동완성 결과에서 직접 확인한 값들이다. 한 지역에 호텔이 몰려있으면
// 근처 소도시가 같은 city ID로 묶이기도 한다(예: 바타안은 발랑가/마리벨레스/
// 모롱이 전부 18868 하나로 묶임 — 지역 전체가 한 "도시" 단위로 등록돼있음).
const CITY_IDS = [
  { id: 18875, label: '앙헬레스/클락' }, // 기존 지역 (변경 없음)
  { id: 180098, label: '산페르난도(팜팡가)' },
  { id: 176012, label: '마발라캇(팜팡가)' },
  { id: 19543, label: '타를락시티' },
  { id: 18217, label: '올롱가포/수빅(잠발레스)' },
  { id: 670825, label: '이바(잠발레스)' },
  { id: 18868, label: '바타안(발랑가/마리벨레스/모롱)' },
  ];

// 꼭 보여야 하는 단골 호텔 (평점순 상위 목록에 안 잡혀도 항상 포함) — 2026-10-08
// 번호는 agoda.com 검색에서 확인한 아고다 호텔 번호. 추가하려면 한 줄씩 늘리면 됨.
const PINNED_HOTELS = [
  { id: 83260113, name: '망고 스위트 (Mango Suites - Angeles)' },
  { id: 47937777, name: '엠마우스 콘도텔 (Emmaus Condotel)' },
  // 2026-11-30 앙헬레스 코리아타운 — 한국 손님들이 즐겨 찾는데 후기 수가 적어 평점순 40위 안에 안 잡히던 호텔
  { id: 48216276, name: '더 타임스 호텔 (THE TIMES HOTEL)' },
  { id: 46778063, name: '더 코아 호텔 앤 스파 (THE KOA HOTEL & SPA)' },
];

// ★ 2026-11-30 핵심 지역은 "평점 좋은 40개"가 아니라 "모든 호텔"을 싣는다
// 클락 프리포트 · 코리아타운 · 프렌드십 하이웨이 · 필드 애비뉴 · 발리바고 — 한국 손님이 실제로 묵는 곳.
// 아고다는 한 번에 받을 수 있는 개수가 정해져 있어서, 정렬 방식을 바꿔 가며(평점순·싼순·비싼순·추천순·별점순)
// 두 날짜(2주 뒤, 5주 뒤)로 여러 번 물어보고 합친다. 그날 매진이라 안 온 호텔도 지난 데이터로 30일간 남겨 둔다.
const CORE_CITY_ID = 18875; // 앙헬레스/클락
// 클락 프리포트 큰 호텔들(로이스·미도리·메리어트·스위소텔·힐튼 등)은 아고다에서 「마발라캇」으로 묶여 있어서 같이 전부 받는다
const CORE_CITY_IDS = [18875, 176012];
// 호텔이 아닌 개인 집·콘도 매물은 이름으로 걸러 냄
const HOME_LISTING_RE = /프라이빗 하우스|아파트먼트|스튜디오|빌라 \(|\bPad\b|Townhouse|TownHouse|Cozy|Home|House Collection|Condo in|Hideout|Transient|Staycation|\d+BR|BR TownHouse/i;
const CORE_SORTS = ['AllGuestsReviewScore', 'PriceAsc', 'PriceDesc', 'Recommended', 'StarRatingDesc'];
const CORE_DAY_OFFSETS = [14, 35];
const CORE_MAX_RESULTS = 100;
const CORE_MIN_STAR = 1;           // 별점 없는 개인 집·콘도 매물은 빼고, 1성 이상 호텔은 모두
const CORE_KEEP_DAYS = 30;          // 안 보인 지 30일 넘으면 목록에서 뺌

// 좌표로 동네 이름 붙이기 (대략적인 경계)
function coreArea(lat, lng) {
    lat = Number(lat); lng = Number(lng);
    if (!lat || !lng) return '';
    if (lat >= 15.150 && lat <= 15.182 && lng >= 120.583 && lng <= 120.610) return '발리바고·필드 애비뉴';
    if ((lat > 15.176 && lng < 120.583) || lng < 120.548) return '클락 프리포트';
    if (lat >= 15.145 && lat <= 15.176 && lng >= 120.545 && lng < 120.583) return '코리아타운·프렌드십';
    return '앙헬레스 시내';
}
const PINNED_REGION = { id: 18875, label: '앙헬레스/클락' };

// ★ 주력 상품 — 호텔 목록 맨 위에 항상 나오는 호텔 (2026-11-03)
// featured: true 가 붙어 홈페이지·패키지 페이지에서 무조건 첫 번째 칸에 나온다.
// 매진이라 아고다가 가격을 안 주는 날에도 사라지지 않도록, 지난 데이터나 아래 기본 정보로 유지한다.
const FEATURED_REGION = { id: 737237, label: '루바오(프라데라 골프장)' };
const FEATURED_HOTELS = [
  {
    hotelId: 12179901,
    name: '프라데라 베르데 (Pradera Verde)',
    image: 'https://pix8.agoda.net/hotelImages/121/12179901/12179901_20010713400086828465.jpg',
    starRating: 0,
    reviewScore: 7.5,
    bookingUrl: 'https://www.agoda.com/ko-kr/partners/partnersearch.aspx?cid=1969951&hid=12179901&currency=PHP',
  },
];

// 지역 하나당 몇 개 호텔을 가져올지 (지역 수가 늘어난 만큼 지역당 개수는 줄여
// 전체 API 호출 부담과 최종 목록 크기를 적정 수준으로 유지)
const MAX_RESULTS_PER_CITY = 40;

// 같은 API를 여러 번 연속 호출할 때 너무 몰아치지 않도록 호출 사이 대기 시간(ms)
const DELAY_BETWEEN_CALLS_MS = 500;

const AGODA_ENDPOINT = 'http://affiliateapi7643.agoda.com/affiliateservice/lt_v1';

function nextWeekDates(dayOffset) {
    const inDate = new Date();
    inDate.setDate(inDate.getDate() + (dayOffset || 14));
    const outDate = new Date(inDate);
    outDate.setDate(outDate.getDate() + 1);
    const fmt = (d) => d.toISOString().slice(0, 10);
    return { checkIn: fmt(inDate), checkOut: fmt(outDate) };
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// 아고다 서버가 가끔 늦거나 JSON이 아닌 오류 화면을 돌려줄 때가 있어(일시 장애)
// 지역마다 최대 3번까지 다시 시도한다. 한 번 호출에 30초 이상 걸리면 끊고 재시도.
const MAX_TRIES = 3;
const TIMEOUT_MS = 30000;

async function fetchAgodaOnce(siteId, apiKey, cityId, hotelIds, opt) {
    opt = opt || {};
    const { checkIn, checkOut } = nextWeekDates(opt.dayOffset);
    const body = {
          criteria: {
                  checkInDate: checkIn,
                  checkOutDate: checkOut,
                  ...(hotelIds ? { hotelId: hotelIds } : { cityId }),
                  additional: {
                            currency: 'PHP',
                            language: 'ko-kr',
                            // 호텔 번호로 조회할 때는 개수·정렬·별점 조건을 넣으면 아고다가 거부함
                            ...(hotelIds ? {} : {
                                      maxResult: opt.maxResult || MAX_RESULTS_PER_CITY,
                                      sortBy: opt.sortBy || 'AllGuestsReviewScore', // 기본: 후기·평점이 좋은 순서로 정렬
                                      minimumStarRating: opt.minStar != null ? opt.minStar : 3,
                            }),
                            occupancy: { numberOfAdult: 2, numberOfChildren: 0 },
                  },
          },
    };

  const res = await fetch(AGODA_ENDPOINT, {
        method: 'POST',
        headers: {
                Authorization: `${siteId}:${apiKey}`,
                'Content-Type': 'application/json',
                'Accept-Encoding': 'gzip,deflate',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  const text = await res.text();
    let data;
    try { data = JSON.parse(text); }
    catch (e) { throw new Error(`HTTP ${res.status} — JSON 아님: ${text.slice(0, 120).replace(/\s+/g, ' ')}`); }
    if (data.error) throw new Error('Agoda API 오류: ' + (data.error.message || JSON.stringify(data.error)));
    return data.results || [];
}

// 성공하면 호텔 목록, 3번 다 실패하면 null (→ 이 지역은 지난번 데이터를 그대로 유지)
async function fetchAgoda(siteId, apiKey, cityId, regionLabel, hotelIds, opt) {
    for (let t = 1; t <= MAX_TRIES; t++) {
          try {
                  const results = await fetchAgodaOnce(siteId, apiKey, cityId, hotelIds, opt);
                  return results.map((h) => ({
                            hotelId: h.hotelId,
                            name: h.hotelName,
                            price: h.dailyRate,
                            crossedOutPrice: h.crossedOutRate,
                            currency: h.currency,
                            image: h.imageURL,
                            starRating: h.starRating,
                            reviewScore: h.reviewScore,
                            bookingUrl: h.landingURL,
                            region: regionLabel,
                            cityId,
                            ...(h.latitude && h.longitude ? { lat: Number(h.latitude), lng: Number(h.longitude) } : {}),
                            ...(hotelIds ? { pinned: true } : {}),
                  }));
          } catch (err) {
                  console.warn(`  ! ${regionLabel} (cityId ${cityId}) ${t}/${MAX_TRIES}번째 실패: ${err.message}`);
                  if (t < MAX_TRIES) await sleep(3000 * t);
          }
    }
    return null;
}

function loadPrevious() {
    try { return JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8')).hotels || []; }
    catch (e) { return []; }
}

async function main() {
    const siteId = process.env.AGODA_SITE_ID;
    const apiKey = process.env.AGODA_API_KEY;
    if (!siteId || !apiKey) {
          throw new Error('AGODA_SITE_ID / AGODA_API_KEY 환경변수(GitHub Secret)가 없습니다.');
    }

  const previous = loadPrevious();
  const seen = new Set();
    const hotels = [];
    let okCities = 0;
    let keptCities = 0;

  // ⓪ 주력 호텔 (프라데라) — 맨 앞. 가격이 오면 최신값, 매진/실패면 지난 데이터, 그것도 없으면 기본 정보
  {
        const ids = FEATURED_HOTELS.map((h) => h.hotelId);
        const got = (await fetchAgoda(siteId, apiKey, FEATURED_REGION.id, FEATURED_REGION.label, ids)) || [];
        for (const base of FEATURED_HOTELS) {
                const fresh = got.find((h) => h.hotelId === base.hotelId);
                const old = previous.find((h) => h.hotelId === base.hotelId);
                let hotel;
                if (fresh && Number(fresh.price) > 0) {
                        hotel = { ...fresh, image: fresh.image || base.image };
                        console.log(`  - 주력 호텔: ${hotel.name} ₱${Math.round(hotel.price)} 조회`);
                } else {
                        hotel = { ...base, price: 0, crossedOutPrice: 0, currency: 'PHP', ...(old || {}), price: 0 };
                        console.log(`  - 주력 호텔: ${base.name} 매진/조회 실패 → 가격 없이 유지`);
                }
                Object.assign(hotel, { region: FEATURED_REGION.label, cityId: FEATURED_REGION.id, pinned: true, featured: true });
                if (!seen.has(hotel.hotelId)) { seen.add(hotel.hotelId); hotels.push(hotel); }
        }
        await sleep(DELAY_BETWEEN_CALLS_MS);
  }

  // ① 단골 호텔 먼저 (실패하면 지난번 데이터 유지)
  {
        const ids = PINNED_HOTELS.map((h) => h.id);
        let pinned = await fetchAgoda(siteId, apiKey, PINNED_REGION.id, PINNED_REGION.label, ids);
        if (!pinned || !pinned.length) {
                pinned = previous.filter((h) => ids.includes(h.hotelId));
                console.log(`  - 단골 호텔: 조회 실패/0개 → 지난 데이터 ${pinned.length}개 유지`);
        } else {
                console.log(`  - 단골 호텔: ${pinned.length}/${ids.length}개 조회 (${pinned.map((h) => h.name).join(', ')})`);
        }
        for (const hotel of pinned) { if (!seen.has(hotel.hotelId)) { seen.add(hotel.hotelId); hotels.push(hotel); } }
        await sleep(DELAY_BETWEEN_CALLS_MS);
  }

  // ①-2 핵심 지역(앙헬레스/클락) 전체 호텔 — 여러 정렬 × 두 날짜로 모아서 합침
  for (const CORE_ID of CORE_CITY_IDS) {
        const label = CITY_IDS.find((c) => c.id === CORE_ID).label;
        const today = new Date().toISOString();
        const got = new Map();
        let calls = 0, okCalls = 0, coreMax = CORE_MAX_RESULTS;
        for (const dayOffset of CORE_DAY_OFFSETS) {
                for (const sortBy of CORE_SORTS) {
                        calls++;
                        let r = await fetchAgoda(siteId, apiKey, CORE_ID, label, null, { sortBy, dayOffset, maxResult: coreMax, minStar: CORE_MIN_STAR });
                        if (r === null && coreMax !== MAX_RESULTS_PER_CITY) {
                                coreMax = MAX_RESULTS_PER_CITY; // 한 번 막히면 이후 호출은 처음부터 기본 개수로
                                // 개수 제한에 걸렸을 수 있으니 기본 개수로 한 번 더
                                r = await fetchAgoda(siteId, apiKey, CORE_ID, label, null, { sortBy, dayOffset, maxResult: MAX_RESULTS_PER_CITY, minStar: CORE_MIN_STAR });
                        }
                        if (r) {
                                okCalls++;
                                for (const h of r) { if (!got.has(h.hotelId) && !HOME_LISTING_RE.test(h.name || '')) got.set(h.hotelId, h); }
                        }
                        await sleep(DELAY_BETWEEN_CALLS_MS);
                }
        }
        // 이번에 안 온 호텔은 지난 데이터에서 30일까지 유지 (가격은 0 = 아고다에서 확인)
        let kept = 0;
        if (okCalls > 0) {
                for (const old of previous) {
                        if (old.cityId !== CORE_ID || got.has(old.hotelId) || seen.has(old.hotelId) || HOME_LISTING_RE.test(old.name || '')) continue;
                        const last = old.lastSeen ? new Date(old.lastSeen) : null;
                        if (!last || (Date.now() - last.getTime()) > CORE_KEEP_DAYS * 86400000) continue;
                        got.set(old.hotelId, { ...old, price: 0, crossedOutPrice: 0, soldOut: true });
                        kept++;
                }
        } else {
                for (const old of previous) { if (old.cityId === CORE_ID && !seen.has(old.hotelId) && !HOME_LISTING_RE.test(old.name || '')) got.set(old.hotelId, old); }
        }
        let added = 0;
        for (const h of got.values()) {
                if (seen.has(h.hotelId)) continue;
                if (!h.soldOut) { h.lastSeen = today; delete h.soldOut; }
                const area = coreArea(h.lat, h.lng);
                if (area) h.area = area;
                seen.add(h.hotelId); hotels.push(h); added++;
        }
        if (okCalls > 0) okCities++; else keptCities++;
        console.log(`  - ${label} 전체: ${okCalls}/${calls}번 조회 성공, 호텔 ${added}개 (그중 매진·지난 데이터 유지 ${kept}개)`);
  }

  // ①-3 단골 호텔인데 그날 매진이라 어디에도 안 잡힌 곳 → 이름과 예약 링크만이라도 남김 (관리자 견적서에서 고를 수 있게)
  for (const p of PINNED_HOTELS) {
        if (seen.has(p.id)) continue;
        const old = previous.find((h) => h.hotelId === p.id);
        seen.add(p.id);
        hotels.push({
                hotelId: p.id, name: (old && old.name) || p.name, image: (old && old.image) || '',
                starRating: (old && old.starRating) || 0, reviewScore: (old && old.reviewScore) || 0,
                bookingUrl: (old && old.bookingUrl) || `https://www.agoda.com/ko-kr/partners/partnersearch.aspx?cid=1969951&hid=${p.id}&currency=PHP`,
                price: 0, crossedOutPrice: 0, currency: 'PHP', region: PINNED_REGION.label, cityId: PINNED_REGION.id,
                pinned: true, soldOut: true,
                ...(old && old.lat ? { lat: old.lat, lng: old.lng, area: old.area } : {}),
        });
        console.log(`  - 단골 호텔 ${p.name}: 이번엔 가격 없음(매진) → 이름·링크만 유지`);
  }

  // ② 지역별 평점순 목록 (핵심 지역은 위에서 이미 다 받았으므로 건너뜀)
  for (const { id: cityId, label } of CITY_IDS) {
        if (CORE_CITY_IDS.includes(cityId)) continue;
        let results = await fetchAgoda(siteId, apiKey, cityId, label);
        if (results === null || results.length === 0) {
                // 실패했거나 0개가 오면 사이트에서 호텔이 사라지지 않도록 지난번 목록을 그대로 씀
                const old = previous.filter((h) => h.cityId === cityId);
                console.log(`  - ${label} (cityId ${cityId}): ${results === null ? '조회 실패' : '0개'} → 지난 데이터 ${old.length}개 유지`);
                results = old;
                keptCities++;
        } else {
                okCities++;
                console.log(`  - ${label} (cityId ${cityId}): ${results.length}개 조회`);
        }
        for (const hotel of results) {
                // 같은 호텔이 여러 지역 조회에 중복으로 잡히는 경우 방지
          if (seen.has(hotel.hotelId)) continue;
                seen.add(hotel.hotelId);
                hotels.push(hotel);
        }
        await sleep(DELAY_BETWEEN_CALLS_MS);
  }

  if (okCities === 0) {
        // 아고다 전체 장애 — 파일을 건드리지 않고 정상 종료(실패 메일 안 보냄). 6시간 뒤 다시 시도됨.
        console.log('아고다 서버 응답 없음 — 기존 agoda-hotels.json 그대로 유지하고 다음 실행 때 다시 시도합니다.');
        return;
  }

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify({ updatedAt: new Date().toISOString(), hotels }, null, 2));
    console.log(`agoda-hotels.json 저장 완료 (총 ${hotels.length}개 호텔, 새로 받음 ${okCities}개 지역 / 지난 데이터 유지 ${keptCities}개 지역)`);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
