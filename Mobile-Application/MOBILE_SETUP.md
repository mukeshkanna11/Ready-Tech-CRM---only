# ReadyTech CRM mobile app

The Expo app uses the existing versioned API at `https://readytech-crm-api.onrender.com/api/v1` by default. For a different API server, set `EXPO_PUBLIC_API_URL` to its `/api/v1` base URL before starting Expo.

```powershell
$env:EXPO_PUBLIC_API_URL = 'http://<development-host>:5000/api/v1'
npm start
```

Sign in through `/auth/mobile/login`. The app stores access and refresh tokens with Expo SecureStore on iOS and Android, rotates refresh tokens through `/auth/mobile/refresh`, and revokes the current device session through `/auth/mobile/logout`. Each device signs in and maintains its own session.

Module navigation is filtered using the signed-in user's role permissions, and the server remains responsible for authorization. The current backend does not consistently apply workspace filters to resource APIs; mobile data requests remain disabled for routes until workspace scoping is verified. The dashboard summary endpoint is also unscoped and is intentionally not called.

Run `npx tsc --noEmit` and `npm run lint` from this directory to check the app.
