// Shared vocabulary for profiles, preferences and prompts.
// Loaded by the browser (window.FUMBLE_OPTIONS) and by the Node server (require).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FUMBLE_OPTIONS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  return {
    genders: [
      { id: 'woman', label: 'Woman' },
      { id: 'man', label: 'Man' },
      { id: 'nonbinary', label: 'Non-binary' },
    ],
    interestedIn: [
      { id: 'women', label: 'Women' },
      { id: 'men', label: 'Men' },
      { id: 'nonbinary', label: 'Non-binary people' },
      { id: 'everyone', label: 'Everyone' },
    ],
    lookingFor: [
      { id: 'relationship', label: 'A proper relationship' },
      { id: 'dates', label: 'Dates and see where it goes' },
      { id: 'casual', label: 'Something casual' },
      { id: 'friends', label: 'New friends, maybe more' },
      { id: 'unsure', label: 'Honestly, not sure yet' },
    ],
    // Children: the user's own status (profile) and what they want to see (dating preferences).
    childrenStatus: [
      { id: '', label: 'Prefer not to say' },
      { id: 'no', label: 'No children' },
      { id: 'yes', label: 'Have children' },
    ],
    childrenPrefs: [
      { id: 'any', label: 'No preference' },
      { id: 'no', label: 'Prefer no children' },
      { id: 'yes', label: 'Prefer has children' },
    ],
    // Relationship types someone is open to / seeking. Ethical non-monogamy is listed prominently.
    relationshipTypes: [
      { id: 'long_term', label: 'Long-term relationship', short: 'Long-term' },
      { id: 'short_term', label: 'Short-term / casual', short: 'Short-term / casual' },
      { id: 'enm', label: 'Ethical non-monogamy', short: 'Ethical non-monogamy' },
      { id: 'open', label: 'Open relationship', short: 'Open relationship' },
      { id: 'polyamory', label: 'Polyamory', short: 'Polyamory' },
      { id: 'friends_first', label: 'Friends first', short: 'Friends first' },
      { id: 'figuring_it_out', label: 'Still figuring it out', short: 'Still figuring it out' },
    ],
    distances: [
      { km: 5, label: 'Within 5 km' },
      { km: 10, label: 'Within 10 km' },
      { km: 25, label: 'Within 25 km' },
      { km: 50, label: 'Within 50 km' },
      { km: 100, label: 'Within 100 km' },
      { km: 0, label: 'Anywhere' },
    ],
    // Grounded, human prompts for people tired of the big apps.
    prompts: [
      { id: 'done', label: "What I'm done with on dating apps" },
      { id: 'sunday', label: 'A good Sunday, for me, looks like' },
      { id: 'real', label: "You'll know I'm a real person because" },
      { id: 'greenflag', label: 'A green flag I look for' },
      { id: 'invite', label: "I'd love an invite to" },
    ],
    // Approximate centres so distance preferences work from a city name.
    cities: {
      'london': [51.5074, -0.1278], 'croydon': [51.3762, -0.0982], 'brighton': [50.8225, -0.1372],
      'manchester': [53.4808, -2.2426], 'bristol': [51.4545, -2.5879], 'birmingham': [52.4862, -1.8904],
      'leeds': [53.8008, -1.5491], 'edinburgh': [55.9533, -3.1883], 'glasgow': [55.8642, -4.2518],
      'cardiff': [51.4816, -3.1791], 'oxford': [51.7520, -1.2577], 'cambridge': [52.2053, 0.1218],
      'liverpool': [53.4084, -2.9916], 'newcastle': [54.9783, -1.6178], 'sheffield': [53.3811, -1.4701],
      'nottingham': [52.9548, -1.1581], 'york': [53.9600, -1.0873], 'bath': [51.3811, -2.3590],
      'dublin': [53.3498, -6.2603], 'belfast': [54.5973, -5.9301], 'paris': [48.8566, 2.3522],
      'berlin': [52.5200, 13.4050], 'amsterdam': [52.3676, 4.9041], 'madrid': [40.4168, -3.7038],
      'barcelona': [41.3874, 2.1686], 'lisbon': [38.7223, -9.1393], 'rome': [41.9028, 12.4964],
      'new york': [40.7128, -74.0060], 'los angeles': [34.0522, -118.2437], 'dallas': [32.7767, -96.7970],
      'austin': [30.2672, -97.7431], 'chicago': [41.8781, -87.6298], 'toronto': [43.6532, -79.3832],
      'sydney': [-33.8688, 151.2093], 'melbourne': [-37.8136, 144.9631],
    },
    // Curated interests people can pick from (they can also add their own).
    interests: ['Live music', 'Film & cinema', 'Pub quizzes', 'Walking & hikes', 'Board games', 'Cooking', 'Art & galleries', 'Theatre',
      'Cycling', 'Coffee snob', 'Books', 'Sci-fi', 'Comedy', 'Vinyl & records', 'Sea swimming', 'Photography', 'Dogs', 'Cats', 'Travel',
      'Architecture', 'Gaming', 'Karaoke', 'Food markets', 'Podcasts'],
    interestLimits: { min: 2, max: 32, count: 12 },
    defaultPrefs: { interestedIn: ['everyone'], ageMin: 18, ageMax: 99, lookingFor: [], maxDistanceKm: 0 },
  };
});
