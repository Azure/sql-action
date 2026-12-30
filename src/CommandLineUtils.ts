import * as path from 'path';
import { ExecOptions } from '@actions/exec/lib/interfaces';
import { ToolRunner } from '@actions/exec/lib/toolrunner';

/**
 * Executes an executable path without tokenizing it as a command line.
 */
export function execTool(toolPath: string, args: string[], options?: ExecOptions): Promise<number> {
    return new ToolRunner(toolPath, args, options).exec();
}

/**
 * Keeps a relative path from being interpreted as a command-line option or response file.
 */
export function literalFilePath(filePath: string): string {
    if (filePath.startsWith('-') || filePath.startsWith('@')) {
        return `.${path.sep}${filePath}`;
    }
    return filePath;
}

/**
 * go-sqlcmd parses -i as a CSV list; quote a single filename when it contains CSV special characters.
 */
export function sqlcmdInputFile(filePath: string): string {
    filePath = literalFilePath(filePath);
    if (!/[",\r\n]/.test(filePath)) {
        return filePath;
    }
    return `"${filePath.replace(/"/g, '""')}"`;
}
