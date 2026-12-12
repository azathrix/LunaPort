using System;
using System.IO;
using System.Globalization;

internal static class EndfieldButtonTest
{
    const string Game = @"D:\Test\Endfield.exe";
    const string Id = "0123456789abcdef0123456789abcdef";
    const string State = "OnMainBtnStateInfoChanged info:strUUID:" + Id +
        ", strState:start_game, eDownloadBtnState:1, bQueryLatestGameInfoResult:1," +
        " bForGameCompleteCheck: 0, bForPatchUpdate: 0, bGameServiceStopped:0," +
        " bNeedLogin:0, bNeedPurchase:0, bPreparingStartGame:0";

    static void Main()
    {
        var now = DateTime.Now;
        var tag = "[" + now.ToString("MM-dd HH:mm:ss.fff", CultureInfo.InvariantCulture) + "] [thread 42] ";
        var log = tag + String.Join("\n" + tag, new [] {
            "csc PrintConfig item:strProjectName: endfield, strGameUUID: " + Id + ",",
            "enter _SwitchGame strUUID:" + Id,
            "CheckGameEntry strGameEntry:" + Game + ", bEntryFileValid:true",
            "OnJsBridgeConnected", "OnRecvWebPageLoaded", State
        });
        if (!EndfieldButton.CanStart(new StringReader(log), 42, now, Game))
            throw new Exception("Ready state not accepted");
        if (EndfieldButton.CanStart(new StringReader(log), 42, now.AddMinutes(1), Game))
            throw new Exception("Previous session accepted");
        foreach (var invalid in new [] {
            log.Replace("thread 42", "thread 43"),
            log.Replace("strUUID:" + Id, "strUUID:other"),
            log.Replace(Game, @"D:\Other\Endfield.exe"),
            log.Replace("bEntryFileValid:true", "bEntryFileValid:false"),
            log.Replace("OnRecvWebPageLoaded", ""),
            log.Replace("OnJsBridgeConnected", ""),
            log.Replace("bNeedLogin:0", "bNeedLogin:1"),
            log.Replace("bForPatchUpdate: 0", "bForPatchUpdate: 1"),
            log.Replace("bPreparingStartGame:0", "bPreparingStartGame:1"),
            log + "\n" + tag + State.Replace("start_game", "update_game"),
            log + "\n" + tag + "enter _SwitchGame strUUID:other"
        }) {
            if (EndfieldButton.CanStart(new StringReader(invalid), 42, now, Game))
                throw new Exception("Unsafe state accepted: " + invalid);
        }
    }
}
