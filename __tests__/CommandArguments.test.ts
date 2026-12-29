import * as path from 'path';
import { ToolRunner } from '@actions/exec/lib/toolrunner';
import AzureSqlAction, { ActionType, IActionInputs, IBuildAndPublishInputs, IDacpacActionInputs, SqlPackageAction } from '../src/AzureSqlAction';
import AzureSqlActionHelper from '../src/AzureSqlActionHelper';
import SqlConnectionConfig from '../src/SqlConnectionConfig';
import SqlUtils from '../src/SqlUtils';

describe('command argument boundaries', () => {
    const server = 'test.database.windows.net';
    let calls: Array<{ tool: string, args: string[] }>;

    beforeEach(() => {
        calls = [];
        jest.spyOn(ToolRunner.prototype, 'exec').mockImplementation(function (this: ToolRunner) {
            calls.push({ tool: Reflect.get(this, 'toolPath'), args: Reflect.get(this, 'args') });
            return Promise.resolve(0);
        });
    });

    afterEach(() => jest.restoreAllMocks());

    function config(serverValue = server, database = 'testdb', user = 'testuser', password = 'placeholder'): SqlConnectionConfig {
        return new SqlConnectionConfig(`Data Source=${quoted(serverValue)};Initial Catalog=${quoted(database)};User ID=${quoted(user)};Password=${quoted(password)}`);
    }

    function quoted(value: string): string {
        return `"${value.replace(/"/g, '""')}"`;
    }

    function sqlInputs(connectionConfig: SqlConnectionConfig, filePath: string, additionalArguments?: string): IActionInputs {
        return { actionType: ActionType.SqlAction, connectionConfig, filePath, additionalArguments, skipFirewallCheck: true };
    }

    function packageInputs(connectionConfig: SqlConnectionConfig, filePath: string, additionalArguments?: string): IDacpacActionInputs {
        return {
            actionType: ActionType.DacpacAction, connectionConfig, filePath, additionalArguments,
            sqlpackageAction: SqlPackageAction.Publish, skipFirewallCheck: true
        };
    }

    function expectedSqlcmd(): string {
        return process.platform === 'win32' ? 'sqlcmd.exe' : 'sqlcmd';
    }

    it('keeps server, database and user values in their own sqlcmd arguments', async () => {
        const connection = config('server name "quoted"', 'database name "quoted"', 'user name "quoted"');
        await new AzureSqlAction(sqlInputs(connection, 'script with spaces.sql')).execute();

        expect(calls).toEqual([{
            tool: expectedSqlcmd(),
            args: ['-S', 'server name "quoted",1433', '-d', 'database name "quoted"', '-U', 'user name "quoted"', '-i', 'script with spaces.sql']
        }]);
    });

    it('keeps a literal quote in a sqlcmd input filename', async () => {
        const filename = 'file "quoted".sql';
        await new AzureSqlAction(sqlInputs(config(), filename)).execute();

        expect(calls).toEqual([{
            tool: expectedSqlcmd(),
            args: ['-S', `${server},1433`, '-d', 'testdb', '-U', 'testuser', '-i', '"file ""quoted"".sql"']
        }]);
    });

    it('keeps commas and quotes in a sqlcmd input filename', async () => {
        const filename = 'file,"quoted".sql';
        await new AzureSqlAction(sqlInputs(config(), filename)).execute();

        expect(calls).toEqual([{
            tool: expectedSqlcmd(),
            args: ['-S', `${server},1433`, '-d', 'testdb', '-U', 'testuser', '-i', '"file,""quoted"".sql"']
        }]);
    });

    it('keeps author-provided sqlcmd arguments in their original order', async () => {
        await new AzureSqlAction(sqlInputs(config(), 'script.sql', '-v Name="value with spaces" Other=value -t 20')).execute();

        expect(calls[0].args).toEqual(['-S', `${server},1433`, '-d', 'testdb', '-U', 'testuser', '-i', 'script.sql', '-v', 'Name=value with spaces', 'Other=value', '-t', '20']);
    });

    it('keeps the firewall query and connection values separate', async () => {
        await SqlUtils.detectIPAddress(config('server name "quoted"', 'database name "quoted"', 'user name "quoted"'));

        expect(calls).toEqual([{
            tool: expectedSqlcmd(),
            args: ['-S', 'server name "quoted",1433', '-d', 'master', '-U', 'user name "quoted"', '-Q', "SELECT 'Validating connection from GitHub SQL Action'"]
        }]);
    });

    it('keeps SqlPackage paths and optional arguments separate', async () => {
        const filename = 'folder with spaces/file "quoted".dacpac';
        const tool = 'folder "quoted"/SqlPackage';
        jest.spyOn(AzureSqlActionHelper, 'getSqlPackagePath').mockResolvedValue(tool);
        await new AzureSqlAction(packageInputs(config(), filename, '/p:Example="value with spaces" /v:Name=value')).execute();

        expect(calls).toEqual([{
            tool,
            args: ['/Action:Publish', '/TargetConnectionString:Data Source="test.database.windows.net";Initial Catalog="testdb";User ID="testuser";Password="placeholder"', `/SourceFile:${filename}`, '/p:Example=value with spaces', '/v:Name=value']
        }]);
    });

    it('preserves the original SqlPackage connection-string quoting', async () => {
        jest.spyOn(AzureSqlActionHelper, 'getSqlPackagePath').mockResolvedValue('SqlPackage');
        const connection = config(server, 'testdb', 'testuser', 'a;b"c');
        await new AzureSqlAction(packageInputs(connection, 'file.dacpac')).execute();

        expect(calls[0].args[1]).toBe('/TargetConnectionString:Data Source="test.database.windows.net";Initial Catalog="testdb";User ID="testuser";Password="a;b""c"');
    });

    it('keeps the build project and its generated path separate from options', async () => {
        const filename = path.join('folder with spaces', 'project "quoted".sqlproj');
        const inputs: IBuildAndPublishInputs = {
            ...packageInputs(config(), filename),
            actionType: ActionType.BuildAndPublish,
            buildArguments: '--configuration Release -p:Example="value with spaces"'
        };
        jest.spyOn(AzureSqlActionHelper, 'getSqlPackagePath').mockResolvedValue('SqlPackage');
        await new AzureSqlAction(inputs).execute();

        expect(calls[0]).toEqual({
            tool: 'dotnet',
            args: ['build', filename, '-p:NetCoreBuild=true', '--configuration', 'Release', '-p:Example=value with spaces']
        });
        expect(calls[1].args).toContain(`/SourceFile:${path.join('folder with spaces', 'bin', 'Release', 'project "quoted".dacpac')}`);
    });
});
