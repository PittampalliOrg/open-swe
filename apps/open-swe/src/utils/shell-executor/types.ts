import { Sandbox } from "@daytonaio/sdk";
import { K8sSandbox } from "../kubernetes-sandbox.js";

// Union type for any sandbox implementation
export type AnySandbox = Sandbox | K8sSandbox;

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
