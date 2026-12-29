import * as path from 'path';

/**
 * Quotes an executable path for @actions/exec, which tokenizes the command name as well as the arguments.
 */
export function quoteToolPath(toolPath: string): string {
    if (!/[\s"]/.test(toolPath)) {
        return toolPath;
    }
    return `"${toolPath.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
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
