import { argStringToArray } from '@actions/exec/lib/toolrunner';

export default class DotnetUtils {

    /***
     * Parses the string input as command line arguments, returns an object where 
     * keys are argument name and values are argument values.
     * - Assumes the string is a properly formatted list of arguments, where name/value pairs
     * are separated by spaces and values with spaces are enclosed by double quotes.
     * - Dashes are preserved in the param names.
     * - Enclosing quotes are removed from the param values.
     * - Params without values (ex. --verbose) are assigned undefined.
     * 
     * Example input: -o "output file" -c configuration -v "m" --force
     * Returns: { "-o":"output file", "-c":"configuration", "-v":"m", "--force":undefined }
     */
    public static async parseCommandArguments(args: string): Promise<object> {
        const dictionary = {};
        const tokens = argStringToArray(args);
        for (let i = 0; i < tokens.length; i++) {
            const option = /^--?[A-Za-z-]+(?:=(.*))?$/.exec(tokens[i]);
            if (!option) {
                continue;
            }
            const name = option[0].split('=')[0];
            if (option[1] !== undefined) {
                dictionary[name] = option[1];
            } else if (i + 1 < tokens.length && !tokens[i + 1].startsWith('-')) {
                dictionary[name] = tokens[++i];
            } else {
                dictionary[name] = undefined;
            }
        }

        return dictionary;
    }

    /**
     * Looks for an argument in a dictionary of argument name/value pairs.
     * Returns the value if found, else returns undefined.
     * @param args A dictionary where keys are arg names and values are arg values.
     * @param argumentToFind The argument to look for.
     * @param alias The alias of the argument to look for.
     */
    public static async findArgument(args: object, argumentToFind: string, alias?: string): Promise<string | undefined> {
        return args[argumentToFind] ?? (alias ? args[alias] : undefined);
    }
}