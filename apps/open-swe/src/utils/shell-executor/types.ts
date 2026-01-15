import { K8sSandbox } from "../kubernetes-sandbox.js";

// Type for sandbox implementation (Kubernetes only)
export type AnySandbox = K8sSandbox;

export interface LocalExecuteResponse {
  exitCode: number;
  result: string;
  artifacts?: {
    stdout: string;
    stderr?: string;
  };
}

export interface ExecuteCommandOptions {
  command: string | string[];
  workdir?: string;
  env?: Record<string, string>;
  timeout?: number;
  sandbox?: AnySandbox;
  sandboxSessionId?: string;
}
