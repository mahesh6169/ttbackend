import { BannerAd, BannerMetrics } from '../../models/bannerAds/index.js';
import { AU_STATES } from '../../models/bannerAds/bannerEnum.js';

// Helper function to get user state
const getUserState = (req) => {
  // 1. Check if user is logged in and has suburb.state
  if (req.user && req.user.suburb && req.user.suburb.state) {
    return req.user.suburb.state;
  }
  
  // 2. Check cookie for non-logged users
  if (req.cookies && req.cookies.userSelectedState) {
    return req.cookies.userSelectedState;
  }
  
  // 3. Default to null (will show ALL state ads)
  return null;
};

// GET /api/bannerAds/serve/:placement
// The public site still asks for the old spot names (TOP-P1, LEFT, ...). Until the visitor side
// is rebuilt (feature 1018) every request gets "no ad", which the site shows as an empty spot.
export const serveAds = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, placement: String(req.params.placement || '').toUpperCase(), ads: [] });
};

const deviceOf = (req) => (/mobile|android|iphone|ipad/i.test(req.headers['user-agent'] || '') ? 'mobile' : 'desktop');

// Adds one view or one tap to the ad and to its daily numbers.
const count = async (req, field) => {
  const ad = await BannerAd.findOneAndUpdate(
    { adId: String(req.params.adId || '').toUpperCase() },
    { $inc: { [`counters.${field}`]: 1 } },
    { new: true }
  );
  if (!ad) return null;
  const state = getUserState(req);
  await BannerMetrics.findOneAndUpdate(
    {
      date: new Date().toISOString().split('T')[0],
      adId: ad.adId,
      businessId: ad.businessId,
      placementId: ad.spot,
      state: AU_STATES.includes(state) ? state : 'ALL',
      device: deviceOf(req),
    },
    { $inc: { [field]: 1 } },
    { upsert: true, setDefaultsOnInsert: true }
  );
  return ad;
};

// POST /api/bannerAds/impression/:adId
export const trackImpression = async (req, res) => {
  try {
    const ad = await count(req, 'impressions');
    if (!ad) return res.status(404).json({ success: false, message: 'Ad not found' });
    res.json({ success: true });
  } catch (error) {
    console.error('Error tracking impression:', error);
    res.status(500).json({ success: false, message: 'Error tracking impression' });
  }
};

// GET /api/bannerAds/click/:adId - counts the tap; a link ad is then sent on to its address.
export const trackClick = async (req, res) => {
  try {
    const ad = await count(req, 'clicks');
    if (!ad) return res.status(404).json({ success: false, message: 'Ad not found' });
    if (ad.tap?.type === 'link' && ad.tap.url) return res.redirect(ad.tap.url);
    res.json({ success: true, message: 'Click tracked successfully' });
  } catch (error) {
    console.error('Error tracking click:', error);
    res.status(500).json({ success: false, message: 'Error tracking click' });
  }
};

// Set user state preference (cookie)
export const setState = async (req, res) => {
  try {
    const { state } = req.body;
    
    // Validate state parameter exists
    if (!state) {
      return res.status(400).json({ 
        success: false, 
        message: 'State parameter is required',
        validStates: AU_STATES.filter(s => s !== 'ALL')
      });
    }
    
    // Validate state is valid
    if (!AU_STATES.includes(state)) {
      return res.status(400).json({ 
        success: false, 
        message: `Invalid state code: ${state}`,
        validStates: AU_STATES.filter(s => s !== 'ALL')
      });
    }
    
    // Set cookie (expires in 1 year)
    res.cookie('userSelectedState', state, {
      maxAge: 365 * 24 * 60 * 60 * 1000, // 1 year
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict'
    });
    
    res.json({ 
      success: true, 
      message: 'State preference saved',
      state: state 
    });
    
  } catch (error) {
    console.error('Error setting state:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Error setting state preference' 
    });
  }
};

// Clear user state selection
export const clearState = async (req, res) => {
  try {
    // Clear the state cookie
    res.clearCookie('userSelectedState', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict'
    });
    
    res.json({ 
      success: true, 
      message: 'State preference cleared successfully' 
    });
    
  } catch (error) {
    console.error('Error clearing state:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Error clearing state preference' 
    });
  }
};

// Get current user state preference
export const getState = async (req, res) => {
  try {
    // Get user state using the helper function
    const userState = getUserState(req);
    
    res.json({ 
      success: true, 
      hasState: !!userState,
      state: userState || null,
      isAuthenticated: !!req.user
    });
    
  } catch (error) {
    console.error('Error getting state:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Error getting state preference' 
    });
  }
};

