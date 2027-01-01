const appJson = require('./app.json');

const getApsEnvironment = () =>
  process.env.IOS_APS_ENVIRONMENT === 'production' ? 'production' : 'development';

module.exports = () => {
  const expo = appJson.expo;

  return {
    ...expo,
    // 시스템 브라우저가 /login/app과 /login/callback을 처리하도록 학생 콘텐츠만 연결한다.
    android: {
      ...expo.android,
      intentFilters: expo.android.intentFilters.map(filter => ({
        ...filter,
        data: filter.data.flatMap(item =>
          ['/club', '/webview/', '/application/', '/feedback', '/subscriptions', '/promotions',
           '/introduce', '/recruit', '/peace', '/game', '/runner', '/menu'].map(pathPrefix => ({ ...item, pathPrefix }))
        ),
      })),
    },
    ios: {
      ...expo.ios,
      entitlements: {
        ...(expo.ios?.entitlements ?? {}),
        'aps-environment': getApsEnvironment(),
      },
    },
  };
};
