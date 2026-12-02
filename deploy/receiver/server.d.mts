import type { Server } from 'node:http';
import type { KeyLookup } from './github-oidc.mjs';
export interface GithubPolicy { repository: string; environment: string; ref: string; workflow?: string }
export interface EnvironmentSettings { appRoot: string; appPort: number; servicePrefix: string; secretFile?: string; github?: GithubPolicy }
export interface ReceiverConfig {
  listen: { host: string; port: number };
  spoolDir: string;
  maxBytes: number;
  oidc?: { audience: string };
  environments: Record<string, EnvironmentSettings>;
}
export interface DeployJob { environment: string; settings: EnvironmentSettings; tgz: string; revision: string; allowDestructive: boolean; workDir: string }
export type DeployOutput = (chunk: string | Uint8Array) => void;
export declare function loadConfig(file: string): ReceiverConfig;
export declare function validateConfig(config: unknown, source?: string): ReceiverConfig;
export declare function createReceiver(
  config: ReceiverConfig,
  deps?: {
    now?: () => number;
    runDeploy?: (job: DeployJob, write: DeployOutput) => Promise<number>;
    log?: (message: string) => void;
    getKey?: KeyLookup;
  },
): Server;
export declare function runRemoteDeploy(job: DeployJob, write: DeployOutput): Promise<number>;
