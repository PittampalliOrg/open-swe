import {
  KubernetesShellExecutor,
  K8sSandboxConfig,
  getKubernetesShellExecutor,
} from "./shell-executor/kubernetes-shell-executor.js";
import { createLogger, LogLevel } from "./logger.js";

const logger = createLogger(LogLevel.INFO, "KubernetesGit");

/**
 * Git operations for Kubernetes sandbox execution.
 * Implements the same interface as Daytona's sandbox.git.* methods.
 */
export class KubernetesGitOperations {
  private executor: KubernetesShellExecutor;
  private credentialHelperConfigured = false;

  constructor(config: K8sSandboxConfig) {
    this.executor = getKubernetesShellExecutor(config);
  }

  /**
   * Configure git credential helper for caching.
   * This is called once per session for improved performance.
   */
  private async configureCredentialHelper(): Promise<void> {
    if (this.credentialHelperConfigured) {
      return;
    }

    try {
      // Configure credential helper with 1-hour timeout
      await this.executor.executeCommand(
        'git config --global credential.helper "cache --timeout=3600"',
        { timeout: 10 },
      );
      this.credentialHelperConfigured = true;
      logger.debug("Git credential helper configured");
    } catch (error) {
      // Non-fatal: credential caching is a performance optimization
      logger.warn("Failed to configure git credential helper", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * Clone a repository into the sandbox.
   * @param url - Repository URL (https://github.com/owner/repo.git)
   * @param targetDir - Target directory for the clone
   * @param branch - Optional branch to clone
   * @param commit - Optional commit to checkout after clone
   * @param _credentialProvider - Ignored (for Daytona compatibility)
   * @param token - GitHub token for authentication
   */
  async clone(
    url: string,
    targetDir: string,
    branch?: string,
    commit?: string,
    _credentialProvider?: string,
    token?: string,
  ): Promise<void> {
    // Ensure credential helper is configured for caching
    await this.configureCredentialHelper();

    logger.info("Cloning repository", {
      url: url.replace(/\/\/[^@]+@/, "//***@"), // Redact token from URL
      targetDir,
      branch,
      hasToken: !!token,
    });

    // Construct authenticated URL if token provided
    let cloneUrl = url;
    if (token) {
      // Support both https and git@ URLs
      if (url.startsWith("https://")) {
        cloneUrl = url.replace("https://", `https://x-access-token:${token}@`);
      }
    }

    // Build clone command
    let command = "git clone --depth 1"; // Shallow clone for speed
    if (branch) {
      command += ` --branch "${branch}"`;
    }
    command += ` "${cloneUrl}" "${targetDir}"`;

    const result = await this.executor.executeCommand(command, {
      timeout: 300, // 5 minutes for large repos
    });

    if (result.exitCode !== 0) {
      // Check for common errors
      if (
        result.artifacts?.stderr?.includes("already exists and is not an empty")
      ) {
        logger.warn("Repository already exists, pulling instead", {
          targetDir,
        });
        await this.pull(targetDir, "git", token || "");
        return;
      }
      throw new Error(
        `Git clone failed (exit code ${result.exitCode}): ${result.artifacts?.stderr || result.result}`,
      );
    }

    // Checkout specific commit if provided
    if (commit) {
      // Need to fetch full history for specific commit
      await this.executor.executeCommand(
        `cd "${targetDir}" && git fetch --unshallow 2>/dev/null || true`,
        { timeout: 120 },
      );
      await this.executor.executeCommand(
        `cd "${targetDir}" && git checkout "${commit}"`,
        { timeout: 30 },
      );
    }

    // Remove credentials from remote URL for security
    await this.executor.executeCommand(
      `cd "${targetDir}" && git remote set-url origin "${url}"`,
      { timeout: 10 },
    );

    logger.info("Repository cloned successfully", { targetDir });
  }

  /**
   * Add files to git staging area.
   * @param repoDir - Repository directory
   * @param files - Array of file paths to add
   */
  async add(repoDir: string, files: string[]): Promise<void> {
    if (files.length === 0) {
      logger.debug("No files to add", { repoDir });
      return;
    }

    // Escape file paths and join
    const fileList = files.map((f) => `"${f}"`).join(" ");
    const command = `git add ${fileList}`;

    const result = await this.executor.executeCommand(command, {
      workdir: repoDir,
      timeout: 30,
    });

    if (result.exitCode !== 0) {
      throw new Error(
        `Git add failed: ${result.artifacts?.stderr || result.result}`,
      );
    }

    logger.debug("Files added to staging", {
      repoDir,
      fileCount: files.length,
    });
  }

  /**
   * Commit staged changes.
   * @param repoDir - Repository directory
   * @param message - Commit message
   * @param authorName - Author name
   * @param authorEmail - Author email
   */
  async commit(
    repoDir: string,
    message: string,
    authorName: string,
    authorEmail: string,
  ): Promise<void> {
    // Escape message for shell
    const escapedMessage = message.replace(/"/g, '\\"').replace(/\$/g, "\\$");

    const command = `git -c user.name="${authorName}" -c user.email="${authorEmail}" commit -m "${escapedMessage}"`;

    const result = await this.executor.executeCommand(command, {
      workdir: repoDir,
      timeout: 30,
    });

    if (result.exitCode !== 0) {
      // Check if nothing to commit
      if (
        result.artifacts?.stdout?.includes("nothing to commit") ||
        result.artifacts?.stderr?.includes("nothing to commit")
      ) {
        logger.info("Nothing to commit", { repoDir });
        return;
      }
      throw new Error(
        `Git commit failed: ${result.artifacts?.stderr || result.result}`,
      );
    }

    logger.info("Changes committed", {
      repoDir,
      message: message.slice(0, 50),
    });
  }

  /**
   * Push changes to remote.
   * @param repoDir - Repository directory
   * @param _credentialProvider - Ignored (for Daytona compatibility)
   * @param token - GitHub token for authentication
   * @returns Error if push fails, void otherwise
   */
  async push(
    repoDir: string,
    _credentialProvider: string,
    token: string,
  ): Promise<void | Error> {
    logger.info("Pushing changes", { repoDir });

    // Get current branch
    const branchResult = await this.executor.executeCommand(
      "git rev-parse --abbrev-ref HEAD",
      { workdir: repoDir, timeout: 10 },
    );
    const branch = branchResult.result.trim();

    // Get remote URL
    const remoteResult = await this.executor.executeCommand(
      "git remote get-url origin",
      { workdir: repoDir, timeout: 10 },
    );
    const remoteUrl = remoteResult.result.trim();

    // Construct authenticated URL
    let authUrl = remoteUrl;
    if (token && remoteUrl.startsWith("https://")) {
      authUrl = remoteUrl.replace(
        "https://",
        `https://x-access-token:${token}@`,
      );
    }

    // Push with credentials
    const command = `git push "${authUrl}" "${branch}"`;

    const result = await this.executor.executeCommand(command, {
      workdir: repoDir,
      timeout: 120,
    });

    if (result.exitCode !== 0) {
      const errorMsg = `Git push failed: ${result.artifacts?.stderr || result.result}`;
      logger.error(errorMsg);
      return new Error(errorMsg);
    }

    logger.info("Changes pushed successfully", { repoDir, branch });
  }

  /**
   * Pull changes from remote.
   * @param repoDir - Repository directory
   * @param _credentialProvider - Ignored (for Daytona compatibility)
   * @param token - GitHub token for authentication
   * @returns Error if pull fails, void otherwise
   */
  async pull(
    repoDir: string,
    _credentialProvider: string,
    token: string,
  ): Promise<void | Error> {
    logger.info("Pulling changes", { repoDir });

    // Get remote URL
    const remoteResult = await this.executor.executeCommand(
      "git remote get-url origin",
      { workdir: repoDir, timeout: 10 },
    );
    const remoteUrl = remoteResult.result.trim();

    // Construct authenticated URL
    let authUrl = remoteUrl;
    if (token && remoteUrl.startsWith("https://")) {
      authUrl = remoteUrl.replace(
        "https://",
        `https://x-access-token:${token}@`,
      );
    }

    // Temporarily update remote URL for pull
    await this.executor.executeCommand(
      `git remote set-url origin "${authUrl}"`,
      { workdir: repoDir, timeout: 10 },
    );

    const result = await this.executor.executeCommand("git pull", {
      workdir: repoDir,
      timeout: 120,
    });

    // Restore original URL (without credentials)
    await this.executor.executeCommand(
      `git remote set-url origin "${remoteUrl}"`,
      { workdir: repoDir, timeout: 10 },
    );

    if (result.exitCode !== 0) {
      const errorMsg = `Git pull failed: ${result.artifacts?.stderr || result.result}`;
      logger.error(errorMsg);
      return new Error(errorMsg);
    }

    logger.info("Changes pulled successfully", { repoDir });
  }

  /**
   * Create and checkout a new branch.
   * @param repoDir - Repository directory
   * @param branchName - Name of the new branch
   */
  async createBranch(repoDir: string, branchName: string): Promise<void> {
    const command = `git checkout -b "${branchName}"`;

    const result = await this.executor.executeCommand(command, {
      workdir: repoDir,
      timeout: 30,
    });

    if (result.exitCode !== 0) {
      // Check if branch already exists
      if (result.artifacts?.stderr?.includes("already exists")) {
        logger.info("Branch already exists, checking out", {
          repoDir,
          branchName,
        });
        await this.executor.executeCommand(`git checkout "${branchName}"`, {
          workdir: repoDir,
          timeout: 30,
        });
        return;
      }
      throw new Error(
        `Git create branch failed: ${result.artifacts?.stderr || result.result}`,
      );
    }

    logger.info("Branch created", { repoDir, branchName });
  }

  /**
   * Get git status.
   * @param repoDir - Repository directory
   * @returns Porcelain status output
   */
  async status(repoDir: string): Promise<string> {
    const result = await this.executor.executeCommand(
      "git status --porcelain",
      {
        workdir: repoDir,
        timeout: 30,
      },
    );

    if (result.exitCode !== 0) {
      throw new Error(
        `Git status failed: ${result.artifacts?.stderr || result.result}`,
      );
    }

    return result.result;
  }
}
