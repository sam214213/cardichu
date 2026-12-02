import type { Server } from 'node:http';
export interface EnvironmentSettings { secretFile: string; appRoot: string; appPort: number; servicePrefix: string }
export interface ReceiverConfig {
  listen: { host: string; port: number };
  spoolDir: string;
  maxBytes: number;
  environments: Record<string, EnvironmentSettings>;
}
export interface DeployJob { environment: string; settings: EnvironmentSettings; tgz: string; revision: string; allowDestructive: boolean; workDir: string }
export type DeployOutput = (chunk: string | Uint8Array) => void;
export declare function loadConfig(file: string): ReceiverConfig;
export declare function createReceiver(
  config: ReceiverConfig,
  deps?: { now?: () => number; runDeploy?: (job: DeployJob, write: DeployOutput) => Promise<number>; log?: (message: string) => void },
): Server;
export declare function runRemoteDeploy(job: DeployJob, write: DeployOutput): Promise<number>;
