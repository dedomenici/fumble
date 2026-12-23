// Place lookup for the location search checker ("Check location") and the map picker.
// Shared by the Node server (fallback when OpenStreetMap can't be reached, and in tests)
// and by the in-browser static preview. Every entry is neighbourhood / town / city level,
// never a street address, for privacy.
// Loaded by the browser (window.FUMBLE_PLACES) and by Node (require).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./options.js'));
  else root.FUMBLE_PLACES = factory(root.FUMBLE_OPTIONS);
})(typeof self !== 'undefined' ? self : this, function (O) {
  const UK = 'United Kingdom', US = 'United States';
  // [name, area (city / region / state, '' if none), country, lat, lng, extra search words]
  const EXTRA = [
    // Same name, different places: the reason this checker exists.
    ['Greenwich', 'London', UK, 51.4826, -0.0077, 'england uk'],
    ['Greenwich', 'New York', US, 43.0906, -73.4987, 'ny usa'],
    ['Greenwich Village', 'New York', US, 40.7336, -74.0027, 'manhattan ny usa'],
    ['Greenwich', 'Connecticut', US, 41.0262, -73.6282, 'ct usa'],
    ['Richmond', 'London', UK, 51.4613, -0.3037, 'england'],
    ['Richmond', 'Virginia', US, 37.5407, -77.4360, 'va usa'],
    ['Kingston', 'London', UK, 51.4123, -0.3007, 'kingston upon thames'],
    ['Kingston', 'Jamaica', 'Jamaica', 17.9712, -76.7936, ''],
    ['Kingston', 'Ontario', 'Canada', 44.2312, -76.4860, ''],
    ['Newport', 'Wales', UK, 51.5842, -2.9977, ''],
    ['Newport', 'Rhode Island', US, 41.4901, -71.3128, 'ri usa'],
    ['Cambridge', 'England', UK, 52.2053, 0.1218, ''],
    ['Cambridge', 'Massachusetts', US, 42.3736, -71.1097, 'ma usa boston'],
    ['Birmingham', 'England', UK, 52.4862, -1.8904, ''],
    ['Birmingham', 'Alabama', US, 33.5186, -86.8104, 'al usa'],
    ['Manchester', 'England', UK, 53.4808, -2.2426, ''],
    ['Manchester', 'New Hampshire', US, 42.9956, -71.4548, 'nh usa'],
    ['Boston', 'Lincolnshire', UK, 52.9789, -0.0266, 'england'],
    ['Boston', 'Massachusetts', US, 42.3601, -71.0589, 'ma usa'],
    ['Perth', 'Scotland', UK, 56.3950, -3.4308, ''],
    ['Perth', 'Western Australia', 'Australia', -31.9523, 115.8613, ''],
    ['London', 'Ontario', 'Canada', 42.9849, -81.2453, ''],
    ['Paris', 'Texas', US, 33.6609, -95.5555, 'tx usa'],
    ['York', 'England', UK, 53.9600, -1.0873, ''],
    ['Hamilton', 'Scotland', UK, 55.7772, -4.0539, ''],
    ['Hamilton', 'Ontario', 'Canada', 43.2557, -79.8711, ''],
    ['Hamilton', '', 'New Zealand', -37.7870, 175.2793, ''],
    ['Victoria', 'London', UK, 51.4965, -0.1447, ''],
    ['Victoria', 'British Columbia', 'Canada', 48.4284, -123.3656, 'bc'],
    ['Stratford', 'London', UK, 51.5416, -0.0030, ''],
    ['Stratford-upon-Avon', 'Warwickshire', UK, 52.1917, -1.7083, 'england'],
    ['Windsor', 'Berkshire', UK, 51.4791, -0.6095, 'england'],
    ['Windsor', 'Ontario', 'Canada', 42.3149, -83.0364, ''],
    ['Oxford', 'England', UK, 51.7520, -1.2577, ''],
    ['Reading', 'England', UK, 51.4543, -0.9781, ''],
    ['Naples', 'Florida', US, 26.1420, -81.7948, 'fl usa'],
    ['Athens', 'Georgia', US, 33.9519, -83.3576, 'ga usa'],
    ['Brooklyn', 'New York', US, 40.6782, -73.9442, 'nyc usa'],
    ['Queens', 'New York', US, 40.7282, -73.7949, 'nyc usa'],
    ['Bronx', 'New York', US, 40.8448, -73.8648, 'nyc usa'],
    ['Staten Island', 'New York', US, 40.5795, -74.1502, 'nyc usa'],
    ['Manhattan', 'New York', US, 40.7831, -73.9712, 'nyc usa'],
    ['Harlem', 'New York', US, 40.8116, -73.9465, 'nyc usa'],
    ['Williamsburg', 'Brooklyn, New York', US, 40.7081, -73.9571, 'nyc usa'],
    ['Buffalo', 'New York', US, 42.8864, -78.8784, 'usa'],
    ['Albany', 'New York', US, 42.6526, -73.7562, 'usa'],
    ['Rochester', 'New York', US, 43.1566, -77.6088, 'usa'],
    ['Syracuse', 'New York', US, 43.0481, -76.1474, 'usa'],
    ['San Diego', 'California', US, 32.7157, -117.1611, 'usa'],
    ['San Jose', 'California', US, 37.3382, -121.8863, 'usa'],
    ['Las Vegas', 'Nevada', US, 36.1699, -115.1398, 'usa'],
    ['Phoenix', 'Arizona', US, 33.4484, -112.0740, 'usa'],
    ['San Antonio', 'Texas', US, 29.4241, -98.4936, 'usa'],
    ['Nashville', 'Tennessee', US, 36.1627, -86.7816, 'usa'],
    ['New Orleans', 'Louisiana', US, 29.9511, -90.0715, 'usa'],
    ['Minneapolis', 'Minnesota', US, 44.9778, -93.2650, 'usa'],
    ['Detroit', 'Michigan', US, 42.3314, -83.0458, 'usa'],
    ['Baltimore', 'Maryland', US, 39.2904, -76.6122, 'usa'],
    ['Pittsburgh', 'Pennsylvania', US, 40.4406, -79.9959, 'usa'],
    ['Salt Lake City', 'Utah', US, 40.7608, -111.8910, 'usa'],
    ['Honolulu', 'Hawaii', US, 21.3069, -157.8583, 'usa'],
    ['Newark', 'New Jersey', US, 40.7357, -74.1724, 'usa'],
    ['Jersey City', 'New Jersey', US, 40.7178, -74.0431, 'usa'],
    ['Hoboken', 'New Jersey', US, 40.7440, -74.0324, 'usa'],
    ['Georgetown', 'Washington DC', US, 38.9097, -77.0654, 'usa'],
    ['Georgetown', '', 'Guyana', 6.8013, -58.1551, ''],
    ['Portland', 'Oregon', US, 45.5152, -122.6784, 'or usa'],
    ['Portland', 'Maine', US, 43.6591, -70.2568, 'me usa'],
    ['Springfield', 'Illinois', US, 39.7817, -89.6501, 'usa'],
    ['Quebec City', 'Quebec', 'Canada', 46.8139, -71.2080, ''],
    ['Calgary', 'Alberta', 'Canada', 51.0447, -114.0719, ''],
    ['Edmonton', 'Alberta', 'Canada', 53.5461, -113.4938, ''],
    ['Winnipeg', 'Manitoba', 'Canada', 49.8951, -97.1384, ''],
    ['Halifax', 'Nova Scotia', 'Canada', 44.6488, -63.5752, ''],
    ['Hobart', 'Tasmania', 'Australia', -42.8821, 147.3272, ''],
    ['Canberra', '', 'Australia', -35.2809, 149.1300, ''],
    ['Gold Coast', 'Queensland', 'Australia', -28.0167, 153.4000, ''],
    ['Christchurch', '', 'New Zealand', -43.5321, 172.6362, ''],
    ['Rotterdam', '', 'Netherlands', 51.9244, 4.4777, ''],
    ['Utrecht', '', 'Netherlands', 52.0907, 5.1214, ''],
    ['Antwerp', '', 'Belgium', 51.2194, 4.4025, ''],
    ['Ghent', '', 'Belgium', 51.0543, 3.7174, ''],
    ['Bruges', '', 'Belgium', 51.2093, 3.2247, ''],
    ['Luxembourg', '', 'Luxembourg', 49.6116, 6.1319, ''],
    ['Frankfurt', '', 'Germany', 50.1109, 8.6821, ''],
    ['Stuttgart', '', 'Germany', 48.7758, 9.1829, ''],
    ['Düsseldorf', '', 'Germany', 51.2277, 6.7735, 'dusseldorf'],
    ['Leipzig', '', 'Germany', 51.3397, 12.3731, ''],
    ['Dresden', '', 'Germany', 51.0504, 13.7373, ''],
    ['Nice', '', 'France', 43.7102, 7.2620, ''],
    ['Toulouse', '', 'France', 43.6047, 1.4442, ''],
    ['Bordeaux', '', 'France', 44.8378, -0.5792, ''],
    ['Lille', '', 'France', 50.6292, 3.0573, ''],
    ['Nantes', '', 'France', 47.2184, -1.5536, ''],
    ['Strasbourg', '', 'France', 48.5734, 7.7521, ''],
    ['Turin', '', 'Italy', 45.0703, 7.6869, 'torino'],
    ['Bologna', '', 'Italy', 44.4949, 11.3426, ''],
    ['Palermo', '', 'Italy', 38.1157, 13.3615, ''],
    ['Bilbao', '', 'Spain', 43.2630, -2.9350, ''],
    ['Málaga', '', 'Spain', 36.7213, -4.4214, 'malaga'],
    ['Granada', '', 'Spain', 37.1773, -3.5986, ''],
    ['Kraków', '', 'Poland', 50.0647, 19.9450, 'krakow'],
    ['Gdańsk', '', 'Poland', 54.3520, 18.6466, 'gdansk'],
    ['Bratislava', '', 'Slovakia', 48.1486, 17.1077, ''],
    ['Sofia', '', 'Bulgaria', 42.6977, 23.3219, ''],
    ['Bucharest', '', 'Romania', 44.4268, 26.1025, ''],
    ['Belgrade', '', 'Serbia', 44.7866, 20.4489, ''],
    ['Sarajevo', '', 'Bosnia and Herzegovina', 43.8563, 18.4131, ''],
    ['Malmö', '', 'Sweden', 55.6050, 13.0038, 'malmo'],
    ['Gothenburg', '', 'Sweden', 57.7089, 11.9746, ''],
    ['Bergen', '', 'Norway', 60.3913, 5.3221, ''],
    // London boroughs and well-known London neighbourhoods
    ['City of London', 'London', UK, 51.5155, -0.0922, 'the city square mile'],
    ['Westminster', 'London', UK, 51.4975, -0.1357, ''],
    ['Kensington', 'London', UK, 51.4990, -0.1930, ''],
    ['Chelsea', 'London', UK, 51.4875, -0.1687, ''],
    ['Hammersmith', 'London', UK, 51.4927, -0.2240, ''],
    ['Fulham', 'London', UK, 51.4800, -0.1950, ''],
    ['Wandsworth', 'London', UK, 51.4571, -0.1918, ''],
    ['Battersea', 'London', UK, 51.4750, -0.1420, ''],
    ['Putney', 'London', UK, 51.4610, -0.2160, ''],
    ['Tooting', 'London', UK, 51.4280, -0.1680, ''],
    ['Balham', 'London', UK, 51.4434, -0.1525, ''],
    ['Streatham', 'London', UK, 51.4279, -0.1235, ''],
    ['Dulwich', 'London', UK, 51.4450, -0.0860, ''],
    ['Deptford', 'London', UK, 51.4780, -0.0260, ''],
    ['Blackheath', 'London', UK, 51.4657, 0.0088, ''],
    ['Woolwich', 'London', UK, 51.4900, 0.0640, ''],
    ['Eltham', 'London', UK, 51.4510, 0.0520, ''],
    ['Catford', 'London', UK, 51.4452, -0.0209, ''],
    ['New Cross', 'London', UK, 51.4755, -0.0390, ''],
    ['Bermondsey', 'London', UK, 51.4980, -0.0640, ''],
    ['Borough', 'London', UK, 51.5045, -0.0910, 'southwark'],
    ['Lambeth', 'London', UK, 51.4900, -0.1190, ''],
    ['Vauxhall', 'London', UK, 51.4861, -0.1230, ''],
    ['Stockwell', 'London', UK, 51.4723, -0.1230, ''],
    ['Elephant and Castle', 'London', UK, 51.4946, -0.0997, ''],
    ['Dalston', 'London', UK, 51.5462, -0.0755, ''],
    ['Stoke Newington', 'London', UK, 51.5620, -0.0730, ''],
    ['Finsbury Park', 'London', UK, 51.5642, -0.1066, ''],
    ['Highbury', 'London', UK, 51.5520, -0.0970, ''],
    ['Holloway', 'London', UK, 51.5530, -0.1210, ''],
    ['Kentish Town', 'London', UK, 51.5505, -0.1405, ''],
    ['Hampstead', 'London', UK, 51.5560, -0.1780, ''],
    ['Kilburn', 'London', UK, 51.5370, -0.1920, ''],
    ['Notting Hill', 'London', UK, 51.5090, -0.1960, ''],
    ['Shepherd\'s Bush', 'London', UK, 51.5045, -0.2265, 'shepherds bush'],
    ['Ealing', 'London', UK, 51.5130, -0.3050, ''],
    ['Chiswick', 'London', UK, 51.4927, -0.2580, ''],
    ['Acton', 'London', UK, 51.5080, -0.2730, ''],
    ['Wembley', 'London', UK, 51.5530, -0.2960, ''],
    ['Harrow', 'London', UK, 51.5806, -0.3420, ''],
    ['Barnet', 'London', UK, 51.6444, -0.1997, ''],
    ['Finchley', 'London', UK, 51.5990, -0.1870, ''],
    ['Enfield', 'London', UK, 51.6520, -0.0810, ''],
    ['Tottenham', 'London', UK, 51.5880, -0.0720, ''],
    ['Walthamstow', 'London', UK, 51.5830, -0.0200, ''],
    ['Leyton', 'London', UK, 51.5700, -0.0150, ''],
    ['Ilford', 'London', UK, 51.5590, 0.0700, ''],
    ['Romford', 'London', UK, 51.5760, 0.1830, ''],
    ['Barking', 'London', UK, 51.5360, 0.0810, ''],
    ['Bethnal Green', 'London', UK, 51.5270, -0.0550, ''],
    ['Bow', 'London', UK, 51.5290, -0.0200, ''],
    ['Canary Wharf', 'London', UK, 51.5054, -0.0235, ''],
    ['Whitechapel', 'London', UK, 51.5194, -0.0600, ''],
    ['Hoxton', 'London', UK, 51.5316, -0.0760, ''],
    ['Angel', 'London', UK, 51.5322, -0.1058, 'islington'],
    ['Soho', 'London', UK, 51.5136, -0.1365, ''],
    ['Mayfair', 'London', UK, 51.5090, -0.1470, ''],
    ['Marylebone', 'London', UK, 51.5225, -0.1535, ''],
    ['Paddington', 'London', UK, 51.5154, -0.1755, ''],
    ['Penge', 'London', UK, 51.4150, -0.0560, ''],
    ['Beckenham', 'London', UK, 51.4080, -0.0260, ''],
    ['Orpington', 'London', UK, 51.3740, 0.0980, ''],
    ['Sidcup', 'London', UK, 51.4260, 0.1030, ''],
    ['Bexleyheath', 'London', UK, 51.4590, 0.1380, ''],
    ['Hounslow', 'London', UK, 51.4680, -0.3610, ''],
    ['Twickenham', 'London', UK, 51.4490, -0.3370, ''],
    ['Teddington', 'London', UK, 51.4240, -0.3330, ''],
    ['Surbiton', 'London', UK, 51.3940, -0.3040, ''],
    ['Uxbridge', 'London', UK, 51.5460, -0.4780, ''],
    ['Croydon', 'London', UK, 51.3762, -0.0982, 'surrey'],
    ['Sutton', 'London', UK, 51.3618, -0.1945, ''],
    ['Bromley', 'London', UK, 51.4060, 0.0132, ''],
    ['Lewisham', 'London', UK, 51.4619, -0.0117, ''],
    ['Wimbledon', 'London', UK, 51.4214, -0.2064, ''],
    ['Kingston upon Thames', 'London', UK, 51.4123, -0.3007, ''],
  ];

  // Which country / region each key in the existing city lookup belongs to.
  const UK_KEYS = new Set(('london croydon brighton manchester bristol birmingham leeds oxford cambridge liverpool newcastle sheffield nottingham york bath coventry leicester derby stoke on trent wolverhampton norwich ipswich exeter plymouth bournemouth southampton portsmouth reading milton keynes canterbury hull sunderland middlesbrough preston blackpool bradford chester').split(' '));
  const SCOT = new Set('edinburgh glasgow aberdeen dundee inverness stirling'.split(' '));
  const WALES = new Set('cardiff swansea newport'.split(' '));
  const NI = new Set('belfast derry londonderry'.split(' '));
  const IRE = new Set('dublin cork galway limerick'.split(' '));
  const LONDON_AREAS = new Set('south london north london east london west london central london hackney brixton peckham camden islington shoreditch greenwich lewisham wimbledon kingston sutton bromley stratford clapham richmond'.split(' '));
  const COUNTRY_OF = {
    paris: 'France', lyon: 'France', marseille: 'France', berlin: 'Germany', munich: 'Germany', hamburg: 'Germany', cologne: 'Germany',
    amsterdam: 'Netherlands', madrid: 'Spain', barcelona: 'Spain', valencia: 'Spain', seville: 'Spain', lisbon: 'Portugal', porto: 'Portugal',
    rome: 'Italy', milan: 'Italy', venice: 'Italy', florence: 'Italy', naples: 'Italy', vienna: 'Austria', brussels: 'Belgium',
    zurich: 'Switzerland', geneva: 'Switzerland', copenhagen: 'Denmark', stockholm: 'Sweden', oslo: 'Norway', helsinki: 'Finland',
    prague: 'Czechia', warsaw: 'Poland', budapest: 'Hungary', athens: 'Greece', ljubljana: 'Slovenia', zagreb: 'Croatia', tallinn: 'Estonia',
    riga: 'Latvia', vilnius: 'Lithuania', kyiv: 'Ukraine', istanbul: 'Turkey', reykjavik: 'Iceland',
    'new york': US, 'los angeles': US, dallas: US, austin: US, chicago: US, 'san francisco': US, seattle: US, boston: US, washington: US,
    miami: US, philadelphia: US, atlanta: US, denver: US, portland: US, houston: US,
    toronto: 'Canada', vancouver: 'Canada', montreal: 'Canada', ottawa: 'Canada', 'mexico city': 'Mexico', 'buenos aires': 'Argentina',
    'sao paulo': 'Brazil', 'rio de janeiro': 'Brazil', santiago: 'Chile', bogota: 'Colombia', lima: 'Peru',
    tokyo: 'Japan', osaka: 'Japan', kyoto: 'Japan', seoul: 'South Korea', beijing: 'China', shanghai: 'China', 'hong kong': 'Hong Kong',
    taipei: 'Taiwan', bangkok: 'Thailand', singapore: 'Singapore', 'kuala lumpur': 'Malaysia', mumbai: 'India', delhi: 'India',
    'new delhi': 'India', bangalore: 'India', dubai: 'United Arab Emirates', 'tel aviv': 'Israel', 'cape town': 'South Africa',
    johannesburg: 'South Africa', nairobi: 'Kenya', lagos: 'Nigeria', cairo: 'Egypt', marrakech: 'Morocco',
    sydney: 'Australia', melbourne: 'Australia', brisbane: 'Australia', perth: 'Australia', adelaide: 'Australia', auckland: 'New Zealand', wellington: 'New Zealand',
  };
  // Regions shown between the place and the country (UK nations, US states for US cities).
  const US_STATE = { 'new york': 'New York', 'los angeles': 'California', dallas: 'Texas', austin: 'Texas', houston: 'Texas', chicago: 'Illinois', 'san francisco': 'California', seattle: 'Washington', boston: 'Massachusetts', miami: 'Florida', philadelphia: 'Pennsylvania', atlanta: 'Georgia', denver: 'Colorado', portland: 'Oregon' };

  const titleCase = s => s.replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
  const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[.'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const round4 = n => Math.round(n * 1e4) / 1e4;

  function mk(name, area, country, lat, lng, extra) {
    const shortName = area && norm(area) !== norm(name) ? name + ', ' + area : name;
    const label = country && !shortName.endsWith(country) ? shortName + ', ' + country : shortName;
    return { name, area: area || '', country: country || '', shortName, label, lat: round4(lat), lng: round4(lng),
      _n: norm(name), _all: norm([name, area, country, extra || ''].join(' ')) };
  }

  const PLACES = [];
  const seen = new Set();
  function add(p) { const k = p._n + '|' + norm(p.area) + '|' + norm(p.country); if (seen.has(k)) return; seen.add(k); PLACES.push(p); }
  EXTRA.forEach(e => add(mk(e[0], e[1], e[2], e[3], e[4], e[5])));
  for (const [key, ll] of Object.entries((O && O.cities) || {})) {
    let area = '', country = '';
    if (LONDON_AREAS.has(key)) { area = key === 'london' ? '' : 'London'; country = UK; if (key === 'greenwich' || key === 'richmond' || key === 'kingston') continue; }
    else if (UK_KEYS.has(key)) { area = 'England'; country = UK; }
    else if (SCOT.has(key)) { area = 'Scotland'; country = UK; }
    else if (WALES.has(key)) { area = 'Wales'; country = UK; }
    else if (NI.has(key)) { area = 'Northern Ireland'; country = UK; }
    else if (IRE.has(key)) country = 'Ireland';
    else { country = COUNTRY_OF[key] || ''; area = US_STATE[key] || ''; }
    if (key === 'washington') area = 'DC';
    // Skip if an EXTRA entry already covers this place (same name, within ~5 km).
    const nm = norm(key);
    if (PLACES.some(p => p._n === nm && Math.abs(p.lat - ll[0]) < 0.05 && Math.abs(p.lng - ll[1]) < 0.08)) continue;
    add(mk(titleCase(key), area, country, ll[0], ll[1], ''));
  }

  // Search the built-in list. Returns up to `limit` clean results, best match first.
  function searchLocal(q, limit = 8) {
    const nq = norm(q);
    if (nq.length < 2) return [];
    const words = nq.split(' ');
    const scored = [];
    PLACES.forEach((p, i) => {
      let score = 0;
      if (p._n === nq) score = 100;
      else if (p._n.startsWith(nq)) score = 80;
      else if (norm(p.shortName) === nq || norm(p.label) === nq) score = 95;
      else if (words.every(w => (' ' + p._all + ' ').includes(' ' + w) || p._all.split(' ').some(x => x.startsWith(w) && w.length >= 3))) {
        score = (' ' + p._n + ' ').includes(' ' + words[0]) && p._n.startsWith(words[0]) ? 60 : 40;
      } else if (p._n.startsWith(words[0]) && words[0].length >= 3 && words.length === 1) score = 50;
      if (score) scored.push({ p, score, i });
    });
    scored.sort((a, b) => b.score - a.score || (a.score >= 80 ? a.p.shortName.length - b.p.shortName.length : 0) || a.i - b.i);
    return scored.slice(0, limit).map(x => clean(x.p));
  }
  const clean = p => ({ label: p.label, shortName: p.shortName, lat: p.lat, lng: p.lng, country: p.country });

  function distanceKm(aLat, aLng, bLat, bLng) {
    const R = 6371, rad = x => x * Math.PI / 180;
    const dLat = rad(bLat - aLat), dLng = rad(bLng - aLng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  // Nearest built-in place to a point (for labelling a pin dropped on the map).
  function nearestLocal(lat, lng) {
    let best = null, bd = Infinity;
    for (const p of PLACES) { const d = distanceKm(lat, lng, p.lat, p.lng); if (d < bd) { bd = d; best = p; } }
    return best ? Object.assign(clean(best), { distanceKm: Math.round(bd * 10) / 10 }) : null;
  }

  // ---------- OpenStreetMap (Nominatim) results -> clean, privacy-safe places ----------
  const COARSE = new Set(['city', 'town', 'village', 'hamlet', 'suburb', 'neighbourhood', 'quarter', 'city_district', 'borough', 'district', 'municipality', 'county', 'state', 'province', 'region', 'island', 'locality', 'administrative']);
  function fromNominatim(item) {
    if (!item || item.lat == null || item.lon == null) return null;
    const a = item.address || {};
    const kind = item.addresstype || item.type || '';
    let name = '';
    if (COARSE.has(kind) && item.name) name = item.name;
    name = name || a.neighbourhood || a.quarter || a.suburb || a.city_district || a.borough || a.village || a.town || a.city || a.municipality || a.county || a.state || '';
    if (!name) return null;
    name = name.replace(/^(Royal Borough of|London Borough of|Borough of|Village of|Town of|City of)\s+(?!Westminster$)/, '').trim() || name;
    if (name === 'Greater London') name = 'London';
    let city = a.city || a.town || '';
    if (city === 'Greater London') city = 'London';
    const cc = String(a.country_code || '').toLowerCase();
    const parts = [];
    const push = v => { if (v && !parts.some(x => norm(x) === norm(v))) parts.push(v); };
    push(name);
    const stripAdmin = v => String(v || '').replace(/^(Village|Town|City|Township|Borough) of\s+/i, '');
    if (cc === 'gb') {
      push(stripAdmin(city));
      if (!city && a.state && a.state !== 'England') push(a.state);
    } else if (cc === 'us' || cc === 'ca' || cc === 'au') {
      push(city && norm(stripAdmin(city)) !== norm(name) ? stripAdmin(city) : '');
      push(a.state);
    } else {
      push(city);
      if (!city && a.state) push(a.state);
    }
    const shortName = parts.join(', ');
    const country = a.country || '';
    const label = country && !parts.some(x => norm(x) === norm(country)) ? shortName + ', ' + country : shortName;
    const lat = Number(item.lat), lng = Number(item.lon);
    if (!isFinite(lat) || !isFinite(lng)) return null;
    // 3 decimals is ~100 m: neighbourhood level, never a doorstep.
    return { label, shortName, lat: Math.round(lat * 1e3) / 1e3, lng: Math.round(lng * 1e3) / 1e3, country, _rank: COARSE.has(kind) ? 0 : 1 };
  }

  // Merge OpenStreetMap results with built-in ones: built-in disambiguations first when they match
  // exactly, duplicates (same short name, or within 3 km with the same first word) removed.
  function mergeResults(primary, secondary, limit = 8) {
    const out = [];
    for (const r of [...primary, ...secondary]) {
      if (!r) continue;
      const dup = out.some(o => norm(o.shortName) === norm(r.shortName) ||
        (norm(o.shortName.split(',')[0]) === norm(r.shortName.split(',')[0]) && distanceKm(o.lat, o.lng, r.lat, r.lng) < 3) ||
        distanceKm(o.lat, o.lng, r.lat, r.lng) < 0.5);
      if (!dup) out.push({ label: r.label, shortName: r.shortName, lat: r.lat, lng: r.lng, country: r.country });
      if (out.length >= limit) break;
    }
    return out;
  }

  return { PLACES, searchLocal, nearestLocal, fromNominatim, mergeResults, distanceKm, normPlace: norm };
});
