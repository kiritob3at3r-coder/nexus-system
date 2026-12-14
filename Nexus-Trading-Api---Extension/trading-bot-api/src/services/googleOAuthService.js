const { OAuth2Client } = require('google-auth-library');
const logger = require('../utils/logger');

// Initialize Google OAuth client
const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

/**
 * Verify a Google ID token and extract user information
 * @param {string} idToken - The ID token from Google Sign-In
 * @returns {Promise<object>} - User info from Google
 */
async function verifyGoogleToken(idToken) {
  try {
    const ticket = await client.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_CLIENT_ID
    });

    const payload = ticket.getPayload();

    // Validate that the token is from Google
    if (!payload) {
      throw new Error('Invalid token payload');
    }

    // Extract user information
    return {
      googleId: payload.sub,           // Google's unique user ID
      email: payload.email,
      emailVerified: payload.email_verified,
      name: payload.name,
      givenName: payload.given_name,
      familyName: payload.family_name,
      picture: payload.picture,
      locale: payload.locale
    };
  } catch (error) {
    logger.error('Google token verification failed', { message: error.message });
    throw new Error('Invalid Google token');
  }
}

/**
 * Exchange authorization code for tokens (alternative flow)
 * @param {string} code - The authorization code from Google
 * @param {string} redirectUri - The redirect URI used
 * @returns {Promise<object>} - Tokens from Google
 */
async function exchangeCodeForTokens(code, redirectUri) {
  try {
    const oAuth2Client = new OAuth2Client(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      redirectUri
    );

    const { tokens } = await oAuth2Client.getToken(code);
    return tokens;
  } catch (error) {
    logger.error('Google code exchange failed', { message: error.message });
    throw new Error('Failed to exchange Google authorization code');
  }
}

/**
 * Get user info from Google using access token
 * @param {string} accessToken - Google access token
 * @returns {Promise<object>} - User info from Google
 */
async function getUserInfoFromAccessToken(accessToken) {
  try {
    const response = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    });

    if (!response.ok) {
      throw new Error('Failed to fetch user info');
    }

    const data = await response.json();

    return {
      googleId: data.sub,
      email: data.email,
      emailVerified: data.email_verified,
      name: data.name,
      givenName: data.given_name,
      familyName: data.family_name,
      picture: data.picture,
      locale: data.locale
    };
  } catch (error) {
    logger.error('Google user info fetch failed', { message: error.message });
    throw new Error('Failed to get user info from Google');
  }
}

module.exports = {
  verifyGoogleToken,
  exchangeCodeForTokens,
  getUserInfoFromAccessToken
};
