'use strict';

// Entitlement bundles are granted directly to individual account IDs. There are no user groups.
const ACCOUNT_BUNDLES = Object.freeze({
  'star-scout': Object.freeze({ id: 'star-scout', rankTags: Object.freeze(['star-scout']), colors: Object.freeze(['star-scout']), defaultColor: 'star-scout' }),
  'vice-city': Object.freeze({ id: 'vice-city', rankTags: Object.freeze(['vice-city']), colors: Object.freeze(['vice-city-pink']), defaultColor: 'vice-city-pink' }),
});
const BUNDLE_IDS = Object.freeze(Object.keys(ACCOUNT_BUNDLES));
const BUNDLE_BY_TAG = new Map(BUNDLE_IDS.flatMap(id => ACCOUNT_BUNDLES[id].rankTags.map(tag => [tag, id])));

function bundleForRankTag(tag) { const id = BUNDLE_BY_TAG.get(tag); return id ? ACCOUNT_BUNDLES[id] : undefined; }
function isBundleId(id) { return Object.hasOwn(ACCOUNT_BUNDLES, id); }

module.exports = { ACCOUNT_BUNDLES, BUNDLE_IDS, bundleForRankTag, isBundleId };
