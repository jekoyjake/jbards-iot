import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { IotStore } from './iot-store';

/** Only admins open the Admin page (the server checks every admin action too). */
export const adminGuard: CanActivateFn = async () => {
  const store = inject(IotStore);
  const router = inject(Router);
  if (!store.plan()) await store.refreshPlan();
  return store.plan()?.isAdmin ? true : router.parseUrl('/');
};
