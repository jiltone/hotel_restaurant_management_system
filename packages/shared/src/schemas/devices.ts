import { z } from 'zod';

export const registerDeviceSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(100),
  kind: z.enum(['desktop', 'mobile']),
});
export type RegisterDeviceInput = z.infer<typeof registerDeviceSchema>;

export interface DeviceDto {
  id: string;
  name: string;
  kind: 'desktop' | 'mobile';
  lastSeenAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}
