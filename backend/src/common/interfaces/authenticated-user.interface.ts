import { AccountStatus, CampusRole } from '@prisma/client';

export interface AuthenticatedUser {
  id: string;
  email: string;
  roles: CampusRole[];
  status: AccountStatus;
}
