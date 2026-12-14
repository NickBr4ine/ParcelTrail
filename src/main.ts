import { parcelServer } from './server';

const port = Number(process.env.PORT ?? 3100);
const server = parcelServer(process.env.PARCEL_DB || 'parcels.sqlite');
server.listen(port, '127.0.0.1', () => {
  const address = server.address();
  if (address && typeof address === 'object') {
    console.log(`ParcelTrail listening on http://127.0.0.1:${address.port}`);
  }
});
