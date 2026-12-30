import * as path from 'path';
import * as core from '@actions/core';
import * as exec from '@actions/exec';
import { argStringToArray } from '@actions/exec/lib/toolrunner';
import * as commandLine from '../src/CommandLineUtils';
import AzureSqlAction, { IBuildAndPublishInputs, IDacpacActionInputs, ActionType, SqlPackageAction, IActionInputs } from "../src/AzureSqlAction";
import AzureSqlActionHelper from "../src/AzureSqlActionHelper";
import DotnetUtils from '../src/DotnetUtils';
import SqlConnectionConfig from '../src/SqlConnectionConfig';
import Constants from '../src/Constants';

beforeEach(() => {
    jest.spyOn(commandLine, 'execTool').mockImplementation((command, args, options) =>
        options === undefined ? exec.exec(command, args) : exec.exec(command, args, options));
});

afterEach(() => jest.restoreAllMocks());

describe('AzureSqlAction tests', () => {
    describe('validate sqlpackage calls for DacpacAction', () => {
        const inputs = [
            ['Publish', '/TargetTimeout:20'],
            ['Publish', '/p:DropObjectsNotInSource=true /p:BlockOnPossibleDataLoss=false /v:RELEASEVERSION="1.0.0"'],
            ['Script', '/DeployScriptPath:script.sql'],
            ['DriftReport', '/OutputPath:report.xml'],
            ['DeployReport', '/OutputPath:report.xml']
        ];

        it.each(inputs)('Validate %s action with args %s', async (actionName, sqlpackageArgs) => {
            let inputs = getInputsWithCustomSqlPackageAction(ActionType.DacpacAction, SqlPackageAction[actionName], sqlpackageArgs) as IDacpacActionInputs;
            let action = new AzureSqlAction(inputs);
    
            let getSqlPackagePathSpy = jest.spyOn(AzureSqlActionHelper, 'getSqlPackagePath').mockResolvedValue('SqlPackage.exe');
            let execSpy = jest.spyOn(exec, 'exec').mockResolvedValue(0);
    
            await action.execute();
    
            expect(getSqlPackagePathSpy).toHaveBeenCalledTimes(1);
            expect(execSpy).toHaveBeenCalledTimes(1);

            const expectedArgs = [`/Action:${actionName}`, `/TargetConnectionString:${inputs.connectionConfig.ConnectionString}`];
            if (actionName !== 'DriftReport') {
                expectedArgs.push(`/SourceFile:${inputs.filePath}`);
            }
            expectedArgs.push(...argStringToArray(sqlpackageArgs));
            expect(execSpy).toHaveBeenCalledWith('SqlPackage.exe', expectedArgs, expect.objectContaining({ silent: true }));
        });
    });

    describe('deployment report capture', () => {
        function getPublishInputs(captureDeploymentReport: boolean, additionalArguments?: string): IDacpacActionInputs {
            return {
                actionType: ActionType.DacpacAction,
                connectionConfig: new SqlConnectionConfig('Server=testServer.database.windows.net;Initial Catalog=testDB;User Id=testUser;Password=placeholder'),
                filePath: './TestPackage.dacpac',
                sqlpackageAction: SqlPackageAction.Publish,
                additionalArguments,
                captureDeploymentReport
            } as IDacpacActionInputs;
        }

        it('injects report and script capture arguments for a Publish when enabled', async () => {
            const action = new AzureSqlAction(getPublishInputs(true));
            jest.spyOn(AzureSqlActionHelper, 'getSqlPackagePath').mockResolvedValue('SqlPackage.exe');
            const execSpy = jest.spyOn(exec, 'exec').mockResolvedValue(0);

            const result = await action.execute();

            expect(execSpy.mock.calls[0][1]).toEqual(expect.arrayContaining([expect.stringMatching(/^\/DeployReportPath:/), expect.stringMatching(/^\/DeployScriptPath:/)]));
            expect(result.reportPath).toBeDefined();
            expect(result.scriptPath).toBeDefined();
        });

        it('does not inject capture arguments when disabled', async () => {
            const action = new AzureSqlAction(getPublishInputs(false));
            jest.spyOn(AzureSqlActionHelper, 'getSqlPackagePath').mockResolvedValue('SqlPackage.exe');
            const execSpy = jest.spyOn(exec, 'exec').mockResolvedValue(0);

            const result = await action.execute();

            expect(execSpy.mock.calls[0][1]).not.toEqual(expect.arrayContaining([expect.stringMatching(/^\/DeployReportPath:/)]));
            expect(result.reportPath).toBeUndefined();
            expect(result.scriptPath).toBeUndefined();
        });

        it('reuses a report path supplied by the caller instead of injecting one', async () => {
            const action = new AzureSqlAction(getPublishInputs(true, '/DeployReportPath:"custom.xml"'));
            jest.spyOn(AzureSqlActionHelper, 'getSqlPackagePath').mockResolvedValue('SqlPackage.exe');
            const execSpy = jest.spyOn(exec, 'exec').mockResolvedValue(0);

            const result = await action.execute();

            expect(result.reportPath).toBe('custom.xml');
            const args = execSpy.mock.calls[0][1]!;
            expect(args.filter(arg => arg.startsWith('/DeployReportPath:'))).toEqual(['/DeployReportPath:custom.xml']);
        });

        it('does not inject capture arguments for a non-Publish action', async () => {
            const inputs = getPublishInputs(true);
            inputs.sqlpackageAction = SqlPackageAction.Script;
            const action = new AzureSqlAction(inputs);
            jest.spyOn(AzureSqlActionHelper, 'getSqlPackagePath').mockResolvedValue('SqlPackage.exe');
            const execSpy = jest.spyOn(exec, 'exec').mockResolvedValue(0);

            const result = await action.execute();

            expect(execSpy.mock.calls[0][1]).not.toEqual(expect.arrayContaining([expect.stringMatching(/^\/DeployReportPath:/)]));
            expect(result.reportPath).toBeUndefined();
        });
    });

    it('throws if SqlPackage.exe fails to publish dacpac', async () => {
        let inputs = getInputs(ActionType.DacpacAction) as IDacpacActionInputs;
        let action = new AzureSqlAction(inputs);

        let getSqlPackagePathSpy = jest.spyOn(AzureSqlActionHelper, 'getSqlPackagePath').mockResolvedValue('SqlPackage.exe');
        jest.spyOn(exec, 'exec').mockRejectedValue(1); 

        expect(await action.execute().catch(() => null)).rejects;
        expect(getSqlPackagePathSpy).toHaveBeenCalledTimes(1);
    });

    it('suppresses raw SqlPackage command logging while forwarding its output', async () => {
        const inputs = getInputs(ActionType.DacpacAction) as IDacpacActionInputs;
        jest.spyOn(AzureSqlActionHelper, 'getSqlPackagePath').mockResolvedValue('SqlPackage.exe');
        const execSpy = jest.spyOn(exec, 'exec').mockResolvedValue(0);
        await new AzureSqlAction(inputs).execute();

        const options = execSpy.mock.calls[0][2]!;
        expect(options.silent).toBe(true);
        expect(options.listeners?.stdout).toEqual(expect.any(Function));
        expect(options.listeners?.stderr).toEqual(expect.any(Function));
    });

    describe('sql script action tests for different auth types', () => {
        // Format: [test case description, connection string, expected sqlcmd arguments]
        const testCases = [
            ['SQL login', 'Server=testServer.database.windows.net;Database=testDB;User Id=testUser;Password=placeholder', '-S testServer.database.windows.net,1433 -d testDB -U "testUser" -i "./TestFile.sql" -t 20'],
            ['AAD password', 'Server=testServer.database.windows.net;Database=testDB;Authentication=Active Directory Password;User Id=testAADUser;Password=placeholder', '-S testServer.database.windows.net,1433 -d testDB --authentication-method=ActiveDirectoryPassword -U "testAADUser" -i "./TestFile.sql" -t 20'],
            ['AAD service principal', 'Server=testServer.database.windows.net;Database=testDB;Authentication=Active Directory Service Principal;User Id=appId;Password=placeholder', '-S testServer.database.windows.net,1433 -d testDB --authentication-method=ActiveDirectoryServicePrincipal -U "appId" -i "./TestFile.sql" -t 20'],
            ['AAD default', 'Server=testServer.database.windows.net;Database=testDB;Authentication=Active Directory Default;', '-S testServer.database.windows.net,1433 -d testDB --authentication-method=ActiveDirectoryDefault -i "./TestFile.sql" -t 20']
        ];

        it.each(testCases)('%s', async (testCase, connectionString, expectedSqlCmdCall) => {
            const inputs = getInputs(ActionType.SqlAction, connectionString) as IActionInputs;
            const action = new AzureSqlAction(inputs);
            const sqlcmdExe = process.platform === 'win32' ? 'sqlcmd.exe' : 'sqlcmd';
    
            const execSpy = jest.spyOn(exec, 'exec').mockResolvedValue(0);
            const exportVariableSpy = jest.spyOn(core, 'exportVariable').mockReturnValue();
    
            await action.execute();
    
            expect(execSpy).toHaveBeenCalledTimes(1);
            expect(execSpy).toHaveBeenCalledWith(sqlcmdExe, argStringToArray(expectedSqlCmdCall), expect.any(Object));
            expect(exportVariableSpy).not.toHaveBeenCalled();
            const env = execSpy.mock.calls[0][2]!.env!;
            expect(env).not.toBe(process.env);
            expect(env[Constants.sqlcmdPasswordEnvVarName]).toBe(
                testCase === 'AAD default' ? process.env[Constants.sqlcmdPasswordEnvVarName] : 'placeholder'
            );
        })
    });

    describe('sql script action tests for different port numbers', () => {
        // Format: [test case description, connection string, expected sqlcmd arguments]
        const testCases = [
            ['Default port', 'Server=testServer.database.windows.net;Database=testDB;User Id=testUser;Password=placeholder', '-S testServer.database.windows.net,1433 -d testDB -U "testUser" -i "./TestFile.sql" -t 20'],
            ['Custom port', 'Server=testServer.database.windows.net,1234;Database=testDB;User Id=testUser;Password=placeholder', '-S testServer.database.windows.net,1234 -d testDB -U "testUser" -i "./TestFile.sql" -t 20']
            ];
            
        it.each(testCases)('%s', async (testCase, connectionString, expectedSqlCmdCall) => {
            const inputs = getInputs(ActionType.SqlAction, connectionString) as IActionInputs;
            const action = new AzureSqlAction(inputs);
            const sqlcmdExe = process.platform === 'win32' ? 'sqlcmd.exe' : 'sqlcmd';
    
            const execSpy = jest.spyOn(exec, 'exec').mockResolvedValue(0);
            await action.execute();
    
            expect(execSpy).toHaveBeenCalledTimes(1);
            expect(execSpy).toHaveBeenCalledWith(sqlcmdExe, argStringToArray(expectedSqlCmdCall), expect.any(Object));
        })
    });

    it('throws if SqlCmd.exe fails to execute sql', async () => {
        let inputs = getInputs(ActionType.SqlAction) as IActionInputs;
        let action = new AzureSqlAction(inputs);

        jest.spyOn(exec, 'exec').mockRejectedValue(1);

        expect(await action.execute().catch(() => null)).rejects;
    });

    describe('validate build actions', () => {
        const inputs = [
            ['Publish', '/p:DropPermissionsNotInSource=true'],
            ['Script', '/DeployScriptPath:script.sql'],
            ['DriftReport', '/OutputPath:report.xml'],
            ['DeployReport', '/OutputPath:report.xml']
        ];

        it.each(inputs)('Validate build and %s action with args %s', async (actionName, sqlpackageArgs) => {
            const inputs = getInputsWithCustomSqlPackageAction(ActionType.BuildAndPublish, SqlPackageAction[actionName], sqlpackageArgs) as IBuildAndPublishInputs;
            const action = new AzureSqlAction(inputs);
            const expectedDacpac = path.join('./bin/Debug', 'TestProject.dacpac');

            const parseCommandArgumentsSpy = jest.spyOn(DotnetUtils, 'parseCommandArguments').mockResolvedValue({});
            const findArgumentSpy = jest.spyOn(DotnetUtils, 'findArgument').mockResolvedValue(undefined);
            const getSqlPackagePathSpy = jest.spyOn(AzureSqlActionHelper, 'getSqlPackagePath').mockResolvedValue('SqlPackage.exe');
            const execSpy = jest.spyOn(exec, 'exec').mockResolvedValue(0);
    
            await action.execute();
    
            expect(parseCommandArgumentsSpy).toHaveBeenCalledTimes(1);
            expect(findArgumentSpy).toHaveBeenCalledTimes(2);
            expect(getSqlPackagePathSpy).toHaveBeenCalledTimes(1);
            expect(execSpy).toHaveBeenCalledTimes(2);
            expect(execSpy).toHaveBeenNthCalledWith(1, 'dotnet', ['build', './TestProject.sqlproj', '-p:NetCoreBuild=true', '--verbose', '--test', 'test value']);
            const expectedArgs = [`/Action:${actionName}`, `/TargetConnectionString:${inputs.connectionConfig.ConnectionString}`];
            if (actionName !== 'DriftReport') {
                expectedArgs.push(`/SourceFile:${expectedDacpac}`);
            }
            expectedArgs.push(...argStringToArray(sqlpackageArgs));
            expect(execSpy).toHaveBeenNthCalledWith(2, 'SqlPackage.exe', expectedArgs, expect.objectContaining({ silent: true }));
        });
    });

    it('throws if dotnet fails to build sqlproj', async () => {
        const inputs = getInputs(ActionType.BuildAndPublish) as IBuildAndPublishInputs;
        const action = new AzureSqlAction(inputs);

        const parseCommandArgumentsSpy = jest.spyOn(DotnetUtils, 'parseCommandArguments').mockResolvedValue({});
        jest.spyOn(exec, 'exec').mockRejectedValueOnce(1);

        expect(await action.execute().catch(() => null)).rejects;
        expect(parseCommandArgumentsSpy).toHaveBeenCalledTimes(1);
    });

    it('throws if build succeeds but fails to publish', async () => {
        const inputs = getInputs(ActionType.BuildAndPublish) as IBuildAndPublishInputs;
        const action = new AzureSqlAction(inputs);

        const parseCommandArgumentsSpy = jest.spyOn(DotnetUtils, 'parseCommandArguments').mockResolvedValue({});
        const getSqlPackagePathSpy = jest.spyOn(AzureSqlActionHelper, 'getSqlPackagePath').mockResolvedValue('SqlPackage.exe');
        const execSpy = jest.spyOn(exec, 'exec').mockImplementation((commandLine) => {
            // Mock implementation where dotnet build is successful but fails the SqlPackage publish 
            if (commandLine === 'dotnet') {
                return Promise.resolve(0);
            } else {
                return Promise.reject(1);
            }
        });

        expect(await action.execute().catch(() => null)).rejects;
        expect(parseCommandArgumentsSpy).toHaveBeenCalledTimes(1);
        expect(getSqlPackagePathSpy).toHaveBeenCalledTimes(1);  // Verify build succeeds and calls into Publish
        expect(execSpy).toHaveBeenCalledTimes(2);
    });
});

describe('validate connection string escaping in sqlpackage commands', () => {
    const inputs = [
        ['Basic connection string', 'Server=testServer;Database=testDB;Authentication=Active Directory Password;User Id=testUser;Password=placeholder', 'Server=testServer;Database=testDB;Authentication=Active Directory Password;User Id=testUser;Password=placeholder;'],
        ['Authentication at the end', 'Server=testServer;Database=testDB;User Id=testUser;Password=placeholder;Authentication=Active Directory Password', 'Server=testServer;Database=testDB;User Id=testUser;Password=placeholder;Authentication=Active Directory Password;'],
        ['Authentication with double quotes', 'Server=testServer;Database=testDB;Authentication="Active Directory Password";User Id=testUser;Password=placeholder', 'Server=testServer;Database=testDB;Authentication=\"\"Active Directory Password\"\";User Id=testUser;Password=placeholder;'],
        ['Authentication with double quotes at the end', 'Server=testServer;Database=testDB;User Id=testUser;Password=placeholder;Authentication="Active Directory Password"', 'Server=testServer;Database=testDB;User Id=testUser;Password=placeholder;Authentication=\"\"Active Directory Password\"\";'],
        ['Authentication with single quotes', 'Server=testServer;Database=testDB;Authentication=\'Active Directory Password\';User Id=testUser;Password=placeholder', 'Server=testServer;Database=testDB;Authentication=\'Active Directory Password\';User Id=testUser;Password=placeholder;'],
        ['Authentication with single quotes at the end', 'Server=testServer;Database=testDB;User Id=testUser;Password=placeholder;Authentication=\'Active Directory Password\'', 'Server=testServer;Database=testDB;User Id=testUser;Password=placeholder;Authentication=\'Active Directory Password\';'],
        ['Password enclosed with double quotes', `Server=test1.database.windows.net;User Id=user;Password="placeholder'=placeholder''c;123";Initial catalog=testdb`, `Server=test1.database.windows.net;User Id=user;Password=""placeholder'=placeholder''c;123"";Initial catalog=testdb;`],
        ['Password enclosed with single quotes', `Server=test1.database.windows.net;User Id=user;Password='placeholder;1""2"placeholder=33';Initial catalog=testdb`, `Server=test1.database.windows.net;User Id=user;Password='placeholder;1""2"placeholder=33';Initial catalog=testdb;`],
        ['Password with double quotes enclosed with double quotes', `Server=test1.database.windows.net;User Id=user;Password="placeholder;1""2""placeholder(012j^72''placeholder;')'=33";Initial catalog=testdb`, `Server=test1.database.windows.net;User Id=user;Password=""placeholder;1""2""placeholder(012j^72''placeholder;')'=33"";Initial catalog=testdb;`],
        ['Password with single quotes enclosed with single quotes', `Server=test1.database.windows.net;User Id=user;Password='placeholder""c;1''2''"''placeholder("0""12j^72''placeholder;'')''=33';Initial catalog=testdb`, `Server=test1.database.windows.net;User Id=user;Password='placeholder""c;1''2''"''placeholder("0""12j^72''placeholder;'')''=33';Initial catalog=testdb;`],
    ];

    it.each(inputs)('%s', async (testName, inputConnectionString, escapedConnectionString) => {
        let inputs = getInputs(ActionType.DacpacAction, inputConnectionString) as IDacpacActionInputs;
        let action = new AzureSqlAction(inputs);

        let getSqlPackagePathSpy = jest.spyOn(AzureSqlActionHelper, 'getSqlPackagePath').mockResolvedValue('SqlPackage.exe');
        let execSpy = jest.spyOn(exec, 'exec').mockResolvedValue(0);

        await action.execute();

        expect(getSqlPackagePathSpy).toHaveBeenCalled();
        expect(inputs.connectionConfig.EscapedConnectionString).toBe(escapedConnectionString);
        expect(execSpy).toHaveBeenCalledWith('SqlPackage.exe', ['/Action:Publish', `/TargetConnectionString:${inputConnectionString}`, '/SourceFile:./TestPackage.dacpac', '/TargetTimeout:20'], expect.objectContaining({ silent: true }));
    });
});

/**
 * Gets test inputs used by the SQL action based on actionType.
 * @param actionType The action type used for testing
 * @param connectionString The custom connection string to be used for the test. If not specified, a default one using SQL login will be used.
 * @returns An ActionInputs objects based on the given action type.
 */
export function getInputs(actionType: ActionType, connectionString: string = ''): IActionInputs {

    const defaultConnectionString = 'Server=testServer.database.windows.net;Initial Catalog=testDB;User Id=testUser;Password=placeholder';
    const config = connectionString ? new SqlConnectionConfig(connectionString) : new SqlConnectionConfig(defaultConnectionString);

    switch(actionType) {
        case ActionType.DacpacAction: {
            return {
                actionType: ActionType.DacpacAction,
                connectionConfig: config,
                filePath: './TestPackage.dacpac',
                sqlpackageAction: SqlPackageAction.Publish,
                additionalArguments: '/TargetTimeout:20'
            } as IDacpacActionInputs;
        }
        case ActionType.SqlAction: {
            return {
                actionType: ActionType.SqlAction,
                connectionConfig: config,
                filePath: './TestFile.sql',
                additionalArguments: '-t 20'
            } as IActionInputs;
        }
        case ActionType.BuildAndPublish: {
            return {
                actionType: ActionType.BuildAndPublish,
                connectionConfig: config,
                filePath: './TestProject.sqlproj',
                buildArguments: '--verbose --test "test value"',
                sqlpackageAction: SqlPackageAction.Publish
            } as IBuildAndPublishInputs
        }
    }
}

/**
 * Gets test inputs used by SQL action based on actionType. Also accepts a custom SqlpackageAction type and additional arguments.
 * @param actionType The action type used for testing
 * @param sqlpackageAction The custom sqlpackage action type to test
 * @param additionalArguments Additional arguments for this action type.
 * @returns An ActionInputs objects based on the given action type.
 */
function getInputsWithCustomSqlPackageAction(actionType: ActionType, sqlpackageAction: SqlPackageAction, additionalArguments: string = ''): IActionInputs {
    const defaultConnectionConfig = new SqlConnectionConfig('Server=testServer.database.windows.net;Initial Catalog=testDB;User Id=testUser;Password=placeholder');

    switch(actionType) {
        case ActionType.DacpacAction: {
            return {
                actionType: ActionType.DacpacAction,
                connectionConfig: defaultConnectionConfig,
                filePath: './TestPackage.dacpac',
                sqlpackageAction: sqlpackageAction,
                additionalArguments: additionalArguments
            } as IDacpacActionInputs;
        }
        case ActionType.SqlAction: {
            return {
                actionType: ActionType.SqlAction,
                connectionConfig: defaultConnectionConfig,
                filePath: './TestFile.sql',
                additionalArguments: additionalArguments
            } as IActionInputs;
        }
        case ActionType.BuildAndPublish: {
            return {
                actionType: ActionType.BuildAndPublish,
                connectionConfig: defaultConnectionConfig,
                filePath: './TestProject.sqlproj',
                buildArguments: '--verbose --test "test value"',
                sqlpackageAction: sqlpackageAction,
                additionalArguments: additionalArguments
            } as IBuildAndPublishInputs
        }
    }
}