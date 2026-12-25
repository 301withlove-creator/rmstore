import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'admin' | 'operator' | 'user';
export type UserStatus = 'active' | 'suspended';
export type DeviceStatus = 'disconnected' | 'qr_pending' | 'pairing' | 'connected';
export type ApiKeyStatus = 'active' | 'revoked';
export type OtpLogStatus = 'queued' | 'sent' | 'verified' | 'expired' | 'failed';
export type OtpMode = 'live' | 'simulation';
export type ApiScope = 'otp:send' | 'otp:verify' | 'message:send' | 'device:read' | 'logs:read';

export type DashboardTab =
  | 'overview'
  | 'devices'
  | 'otp'
  | 'apikeys'
  | 'docs'
  | 'users'
  | 'logs';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  status: UserStatus;
  monthlyQuota: number;
  otpSentThisMonth: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DeviceRecord {
  deviceId: string;
  ownerId: string;
  name: string;
  phoneNumber?: string;
  status: DeviceStatus;
  autoReconnect: boolean;
  webhookUrl?: string;
  webhookEnabled: boolean;
  totalSent: number;
  lastConnectedAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ApiKeyRecord {
  keyId: string;
  ownerId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  deviceId: string;
  allowedOrigins: string;
  scopes: ApiScope[];
  status: ApiKeyStatus;
  rateLimitPerMinute: number;
  totalRequests: number;
  lastUsedAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface OtpTemplateRecord {
  templateId: string;
  ownerId: string;
  name: string;
  appName: string;
  messageBody: string;
  codeLength: number;
  expiryMinutes: number;
  isDefault: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface OtpLogRecord {
  logId: string;
  ownerId: string;
  deviceId: string;
  apiKeyId?: string;
  recipient: string;
  channel: 'whatsapp_otp' | 'whatsapp_text';
  appName: string;
  status: OtpLogStatus;
  mode: OtpMode;
  messagePreview: string;
  externalRef?: string;
  errorMessage?: string;
  verifiedAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface GatewaySettingsRecord {
  settingId: string;
  defaultMonthlyQuota: number;
  defaultRateLimit: number;
  defaultOtpExpiryMinutes: number;
  requireOriginCheck: boolean;
  maintenanceMode: boolean;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface HostConfig {
  appName: string;
  baseUrl: string;
  apiBaseUrl: string;
  hosting: {
    protocol: string;
    host: string;
  };
  endpoints: {
    health?: string;
    status: string;
    sendOtp: string;
    verifyOtp: string;
    sendMessage: string;
    devices: string;
  };
}

export interface BaileysSessionSnapshot {
  deviceId: string;
  ownerId: string;
  status: DeviceStatus;
  qrDataUrl: string | null;
  pairingCode: string | null;
  phoneNumber: string | null;
  pushName: string | null;
  lastError: string | null;
  updatedAt: string;
}
