import * as core from "@actions/core";
import * as exec from "@actions/exec";
import SqlUtils from "../src/SqlUtils";
import SqlConnectionConfig from '../src/SqlConnectionConfig';

describe('SqlUtils tests', () => {
    afterEach(() => {
       jest.restoreAllMocks();
    });

    it('detectIPAddress should return ipaddress', async () => {
        const execSpy = jest.spyOn(exec, 'exec').mockImplementation((_commandLine, _args, options) => {
            let sqlClientError = `Client with IP address '1.2.3.4' is not allowed to access the server.`;
            options!.listeners!.stderr!(Buffer.from(sqlClientError));
            return Promise.reject(1);
        });
        const ipAddress = await SqlUtils.detectIPAddress(getConnectionConfig());

        expect(execSpy).toHaveBeenCalledTimes(1);
        expect(ipAddress).toBe('1.2.3.4');
    });

    it('detectIPAddress should return empty', async () => {
        const execSpy = jest.spyOn(exec, 'exec').mockResolvedValue(0);
        const ipAddress = await SqlUtils.detectIPAddress(getConnectionConfig());

        expect(execSpy).toHaveBeenCalledTimes(1);
        expect(ipAddress).toBe('');
    });

    it('detectIPAddress should throw error', async () => {
        const execSpy = jest.spyOn(exec, 'exec').mockRejectedValue(1);
        let error: Error | undefined;
        try {
            await SqlUtils.detectIPAddress(getConnectionConfig());
        }
        catch (e) {
            error = e;
        }

        expect(error).toBeDefined();
        expect(error!.message).toMatch('Failed to add firewall rule. Unable to detect client IP Address.');
        expect(execSpy).toHaveBeenCalledTimes(2);
    });

    it('detectIPAddress should retry connection with DB if master connection fails', async () => {
        const originalPassword = process.env.SQLCMDPASSWORD;
        const exportSpy = jest.spyOn(core, 'exportVariable').mockReturnValue();
        const execSpy = jest.spyOn(exec, 'exec').mockRejectedValueOnce(1).mockResolvedValue(0);

        const ipAddress = await SqlUtils.detectIPAddress(getConnectionConfig());

        expect(exportSpy).not.toHaveBeenCalled();
        expect(process.env.SQLCMDPASSWORD).toBe(originalPassword);
        for (const [, , options] of execSpy.mock.calls) {
            expect(options!.env!.SQLCMDPASSWORD).toBe('placeholder');
        }
        expect(execSpy).toHaveBeenCalledTimes(2);
        expect(ipAddress).toBe('');
    });

    it('detectIPAddress should fail if retry fails again', async () => {
        const execSpy = jest.spyOn(exec, 'exec').mockRejectedValueOnce(1).mockImplementation((_commandLine, _args, options) => {
            options!.listeners!.stderr!(Buffer.from('Custom connection error message.'));
            return Promise.reject(1);
        });

        let error: Error | undefined;
        try {
            await SqlUtils.detectIPAddress(getConnectionConfig());
        }
        catch (e) {
            error = e;
        }

        expect(error).toBeDefined();
        expect(error!.message).toMatch('Failed to add firewall rule. Unable to detect client IP Address.');
        expect(execSpy).toHaveBeenCalledTimes(2);
    });

    it('only extracts a valid IPv4 address from an Azure SQL firewall denial', () => {
        const parse = Reflect.get(SqlUtils, 'parseErrorForIpAddress').bind(SqlUtils) as (error: string) => string | undefined;
        expect(parse("Cannot open server 'sample' requested by the login. Client with IP address '203.0.113.42' is not allowed to access the server.")).toBe('203.0.113.42');
        expect(parse("Client with IP address '1.2.3.4' is not allowed to access the server.")).toBe('1.2.3.4');
        expect(parse("Client with IP address '0.0.0.0' is not allowed to access the server.")).toBeUndefined();
        expect(parse("Client with IP address '999.2.3.4' is not allowed to access the server.")).toBeUndefined();
        expect(parse("Client with IP address '1.2.3.256' is not allowed to access the server.")).toBeUndefined();
        expect(parse("dial tcp 0.0.0.0:1433: connect: connection refused")).toBeUndefined();
        expect(parse("SQL Server version 17.0.1000.7; upstream 1.2.3.4")).toBeUndefined();
        expect(parse("1.2.3.4: authentication failed")).toBeUndefined();
    });

    it('does not treat unrelated output as a firewall denial', async () => {
        const execSpy = jest.spyOn(exec, 'exec').mockImplementation((_commandLine, _args, options) => {
            options!.listeners!.stderr!(Buffer.from('dial tcp 0.0.0.0:1433: connect: connection refused'));
            return Promise.reject(1);
        });

        await expect(SqlUtils.detectIPAddress(getConnectionConfig())).rejects.toThrow('Unable to detect client IP Address.');
        expect(execSpy).toHaveBeenCalledTimes(2);
    });
});

function getConnectionConfig(): SqlConnectionConfig {
    return new SqlConnectionConfig('Server=testServer.database.windows.net;Initial Catalog=testDB;User Id=testUser;Password=placeholder');
}