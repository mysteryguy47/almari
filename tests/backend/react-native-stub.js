/**
 * The server tests run in plain Node, standing in for the web app. The sync
 * code asks react-native which platform it is on, and to be told when the app
 * goes to the background.
 */
module.exports = {
  Platform: { OS: 'web', select: (o) => o.web ?? o.default },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
};
