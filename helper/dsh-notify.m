// DSH Notify — a tiny macOS notification helper for dsh-approval-notify.
//
// macOS's scripted `display notification` (osascript) has no click handler, so a
// banner can never bring DSH back to the front. This helper posts the banner from
// its own app bundle and handles the click: it activates the DSH desktop app, or
// opens the advertised web GUI URL when only `dsh web` is running.
//
// It uses UNUserNotificationCenter so macOS records the authorization per bundle
// id and lists the app in System Settings → Notifications.
//
// Usage:
//   dsh-notify --status                       # print authorization, then exit
//   dsh-notify --request                      # ask once, print granted/denied
//   dsh-notify --daemon [--inbox dir] [--lock-file path] [--last-url-file path]
//              [--click-file path] [--timeout 120]
//   dsh-notify --title T [--subtitle S] [--body B] [--sound Glass]
//              [--activate com.deepseek.dsh] [--focus-url dsh://open]
//              [--url https://...]
//              [--identifier key] [--click-file path] [--timeout 120]
//   dsh-notify --activate-now --activate com.deepseek.dsh [--url ...]
//   dsh-notify --simulate-click key [--action OPEN|MUTE_10M] [--click-file path]
//
// A banner click appends {"id":"<notification identifier>","action":"OPEN|MUTE_10M","at":<ms>}
// to the click file before activating DSH. The Host plugin owns the identifier →
// session mapping and turns that record into in-app session navigation or 10m mute.
//
// In `--daemon` mode a single flock-guarded process serves all post/dismiss
// commands from an inbox spool directory and exits automatically after `--timeout`
// seconds of inactivity.

#import <Cocoa/Cocoa.h>
#import <UserNotifications/UserNotifications.h>
#import <stdatomic.h>
#import <sys/file.h>

/// Thread-safe daemon activity timestamp shared between the main run loop and
/// background UNUserNotificationCenter delegate callbacks.
static _Atomic double gDaemonLastActivity = 0.0;

static NSString *stringField(NSDictionary *dict, NSString *key) {
  id val = dict[key];
  return [val isKindOfClass:[NSString class]] ? (NSString *)val : nil;
}

static double numberField(NSDictionary *dict, NSString *key) {
  id val = dict[key];
  return [val isKindOfClass:[NSNumber class]] ? [val doubleValue] : 0.0;
}

/// Authorization values printed by `--status`:
/// 0 not determined, 1 denied, 2 authorized, 3 provisional, 4 ephemeral.
static NSString *const kDefaultBundleId = @"com.deepseek.dsh";

static NSString *defaultAppSupportDir(void) {
  return [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support/dsh-approval-notify"];
}

/// Shared append-only click log. Kept outside argv because cold-launched clicks
/// arrive with no posting arguments, so the delegate must know it independently.
static NSString *defaultClickFile(void) {
  return [defaultAppSupportDir() stringByAppendingPathComponent:@"clicks.jsonl"];
}

/// Persisted web GUI URL (0600) so cold-launched clicks can still reopen `dsh web`.
static NSString *defaultLastUrlFile(void) {
  return [defaultAppSupportDir() stringByAppendingPathComponent:@"last-url.txt"];
}

static NSString *defaultInboxDir(void) {
  return [defaultAppSupportDir() stringByAppendingPathComponent:@"inbox"];
}

static NSString *defaultLockFile(void) {
  return [defaultAppSupportDir() stringByAppendingPathComponent:@"daemon.lock"];
}

static void saveLastUrl(NSString *url, NSString *lastUrlFile) {
  if ([url length] == 0) return;
  NSString *target = [lastUrlFile length] > 0 ? lastUrlFile : defaultLastUrlFile();
  NSFileManager *fm = [NSFileManager defaultManager];
  NSString *dir = [target stringByDeletingLastPathComponent];
  [fm createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil];
  NSData *data = [url dataUsingEncoding:NSUTF8StringEncoding];
  if (data == nil) return;
  [fm createFileAtPath:target contents:data attributes:@{ NSFilePosixPermissions : @(0600) }];
}

static NSString *loadLastUrl(NSString *lastUrlFile) {
  NSString *target = [lastUrlFile length] > 0 ? lastUrlFile : defaultLastUrlFile();
  NSString *raw = [NSString stringWithContentsOfFile:target encoding:NSUTF8StringEncoding error:nil];
  if ([raw length] == 0) return nil;
  NSString *trimmed = [raw stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  return [trimmed length] > 0 ? trimmed : nil;
}

@interface DSHNotifyDelegate : NSObject <UNUserNotificationCenterDelegate>
@property (nonatomic, copy) NSString *bundleId;
@property (nonatomic, copy) NSString *focusUrl;
@property (nonatomic, copy) NSString *url;
@property (nonatomic, copy) NSString *clickFile;
@property (nonatomic, copy) NSString *lastUrlFile;
@property (nonatomic, assign) BOOL daemonMode;
@property (nonatomic, copy) void (^onActivity)(void);
- (void)activateTarget;
- (void)activateWithBundleId:(NSString *)bundleId focusUrl:(NSString *)focusUrl url:(NSString *)url;
- (void)reportClick:(NSString *)clickId action:(NSString *)action;
@end

@implementation DSHNotifyDelegate

/// Append one click record for the Host plugin's tail watcher (best effort).
- (void)reportClick:(NSString *)clickId action:(NSString *)action {
  if ([clickId length] == 0) return;
  NSString *target = [self.clickFile length] > 0 ? self.clickFile : defaultClickFile();
  NSFileManager *fm = [NSFileManager defaultManager];
  NSString *directory = [target stringByDeletingLastPathComponent];
  [fm createDirectoryAtPath:directory withIntermediateDirectories:YES attributes:nil error:nil];
  if (![fm fileExistsAtPath:target]) {
    [fm createFileAtPath:target contents:nil attributes:@{ NSFilePosixPermissions : @(0600) }];
  }
  NSString *normalizedAction = [action length] > 0 ? action : @"OPEN";
  NSDictionary *record = @{
    @"id" : clickId,
    @"action" : normalizedAction,
    @"at" : @([[NSDate date] timeIntervalSince1970] * 1000.0),
  };
  NSData *json = [NSJSONSerialization dataWithJSONObject:record options:0 error:nil];
  if (json == nil) return;
  NSFileHandle *handle = [NSFileHandle fileHandleForWritingAtPath:target];
  if (handle == nil) return;
  @try {
    [handle seekToEndOfFile];
    [handle writeData:json];
    [handle writeData:[@"\n" dataUsingEncoding:NSUTF8StringEncoding]];
  } @catch (NSException *exception) {
  }
  [handle closeFile];
}

- (void)activateTarget {
  [self activateWithBundleId:self.bundleId focusUrl:self.focusUrl url:self.url];
}

- (void)activateWithBundleId:(NSString *)bundleId focusUrl:(NSString *)focusUrl url:(NSString *)url {
  BOOL running = NO;
  if ([bundleId length] > 0) {
    NSArray<NSRunningApplication *> *apps =
        [NSRunningApplication runningApplicationsWithBundleIdentifier:bundleId];
    for (NSRunningApplication *app in apps) {
      BOOL activated = NO;
      if (@available(macOS 14.0, *)) {
        [NSApp yieldActivationToApplication:app];
        activated = [app activateWithOptions:0];
      } else {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        activated = [app activateWithOptions:NSApplicationActivateIgnoringOtherApps];
#pragma clang diagnostic pop
      }
      if (activated) {
        running = YES;
        break;
      }
    }
  }
  // The desktop app's own URL handler restores, focuses and (if needed) launches
  // the window, so invoke it even when the process is running in case the window
  // was minimized or closed.
  BOOL openedFocusUrl = NO;
  if ([focusUrl length] > 0) {
    NSURL *focus = [NSURL URLWithString:focusUrl];
    if (focus != nil) openedFocusUrl = [[NSWorkspace sharedWorkspace] openURL:focus];
  }
  if (running || openedFocusUrl) return;
  NSString *webUrl = [url length] > 0 ? url : loadLastUrl(self.lastUrlFile);
  if ([webUrl length] > 0) {
    NSURL *target = [NSURL URLWithString:webUrl];
    if (target != nil) [[NSWorkspace sharedWorkspace] openURL:target];
  }
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completionHandler {
  if (@available(macOS 11.0, *)) {
    completionHandler(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList
                      | UNNotificationPresentationOptionSound);
  } else {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    completionHandler(UNNotificationPresentationOptionAlert | UNNotificationPresentationOptionSound);
#pragma clang diagnostic pop
  }
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
    didReceiveNotificationResponse:(UNNotificationResponse *)response
             withCompletionHandler:(void (^)(void))completionHandler {
  if (self.onActivity != nil) self.onActivity();
  NSString *clickId = response.notification.request.identifier;
  NSString *actionId = response.actionIdentifier;
  if ([actionId isEqualToString:@"MUTE_10M"]) {
    // Quick mute: record the action for the Host without foregrounding DSH.
    [self reportClick:clickId action:@"MUTE_10M"];
    completionHandler();
    if (!self.daemonMode) {
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.15 * NSEC_PER_SEC)),
                     dispatch_get_main_queue(), ^{
        exit(0);
      });
    }
    return;
  }
  // Record which banner was clicked before activating DSH. This path runs both
  // in the posting/daemon process (warm click) and in a fresh process macOS
  // launches for a banner whose poster already exited (cold click).
  NSDictionary *info = response.notification.request.content.userInfo;
  NSString *respBundleId = stringField(info, @"bundleId") ?: self.bundleId;
  NSString *infoUrl = stringField(info, @"url");
  NSString *respUrl = infoUrl ?: self.url;
  NSString *infoFocus = stringField(info, @"focusUrl");
  NSString *respFocusUrl = infoFocus != nil ? infoFocus : (infoUrl == nil ? self.focusUrl : nil);
  [self reportClick:clickId action:@"OPEN"];
  completionHandler();
  // The system foregrounds this helper for a banner click right after the
  // response. Wait for that switch, then put DSH in front so the user ends up
  // in DSH rather than in the invisible helper.
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.35 * NSEC_PER_SEC)),
                 dispatch_get_main_queue(), ^{
    [self activateWithBundleId:respBundleId focusUrl:respFocusUrl url:respUrl];
    if (!self.daemonMode) {
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.45 * NSEC_PER_SEC)),
                     dispatch_get_main_queue(), ^{
        exit(0);
      });
    }
  });
}

@end

/// Read the value that follows `--flag`, or nil when the flag is absent.
static NSString *valueAfter(NSArray<NSString *> *args, NSUInteger *index, NSString *flag) {
  NSString *arg = args[*index];
  if (![arg isEqualToString:flag]) return nil;
  if (*index + 1 >= args.count) return nil;
  *index += 1;
  return args[*index];
}

/// Write the delivery result where the launching process can read it.
static void writeReport(NSString *path, NSString *line) {
  if ([path length] == 0) return;
  [line writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil];
}

/// Keep the run loop alive briefly so a completion handler can fire.
static void pump(NSTimeInterval seconds) {
  static BOOL launched = NO;
  if (!launched) {
    launched = YES;
    // A click on an old banner launches this bundle; finishing the launch lets
    // UserNotifications deliver the response and keeps LaunchServices from
    // reporting a failed launch when main() returns moments later.
    [NSApp finishLaunching];
  }
  [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:seconds]];
}

static void postNotificationRequest(
    UNUserNotificationCenter *center,
    DSHNotifyDelegate *delegate,
    NSString *title,
    NSString *subtitle,
    NSString *body,
    NSString *sound,
    NSString *bundleId,
    NSString *focusUrl,
    NSString *url,
    NSString *identifier,
    NSString *locale,
    NSString *reportPath,
    BOOL exitOnFailure) {
  if ([url length] > 0) {
    saveLastUrl(url, delegate.lastUrlFile);
  }
  NSString *resolvedBundleId = [bundleId length] > 0 ? bundleId : kDefaultBundleId;
  BOOL desktopRunningAtPost = ([resolvedBundleId length] > 0
      && [[NSRunningApplication runningApplicationsWithBundleIdentifier:resolvedBundleId] count] > 0);
  NSString *resolvedFocusUrl = (!desktopRunningAtPost && [url length] > 0) ? nil : focusUrl;
  delegate.bundleId = resolvedBundleId;
  delegate.url = url;
  delegate.focusUrl = resolvedFocusUrl;

  NSMutableDictionary *userInfo = [NSMutableDictionary dictionary];
  userInfo[@"bundleId"] = resolvedBundleId;
  if ([resolvedFocusUrl length] > 0) userInfo[@"focusUrl"] = resolvedFocusUrl;
  if ([url length] > 0) userInfo[@"url"] = url;

  BOOL isChinese = ([locale length] > 0 && [[locale lowercaseString] hasPrefix:@"zh"]);
  NSString *notifyId = [identifier length] > 0 ? identifier : [[NSUUID UUID] UUIDString];
  void (^post)(void) = ^{
    UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
    content.title = title ?: @"";
    if ([subtitle length] > 0) content.subtitle = subtitle;
    content.body = body ?: @"";
    content.categoryIdentifier = isChinese ? @"DSH_OPEN_ZH" : @"DSH_OPEN";
    content.userInfo = userInfo;
    if ([sound length] > 0) content.sound = [UNNotificationSound soundNamed:sound];
    UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:notifyId
                                                                         content:content
                                                                         trigger:nil];
    [center addNotificationRequest:request withCompletionHandler:^(NSError *error) {
      if (error != nil) {
        fprintf(stderr, "error %s\n", error.localizedDescription.UTF8String ?: "unknown");
        writeReport(reportPath, [NSString stringWithFormat:@"error %@", error.localizedDescription ?: @"unknown"]);
        if (exitOnFailure) exit(3);
        return;
      }
      writeReport(reportPath, @"ok");
      if (exitOnFailure) {
        fprintf(stdout, "ok\n");
        fflush(stdout);
      }
    }];
  };

  // Never ask for authorization implicitly: a banner attempt must not pop a
  // system dialog. `--request` is the only path that shows the prompt, and the
  // settings page triggers it explicitly.
  [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
    if (settings.authorizationStatus == UNAuthorizationStatusDenied) {
      fprintf(stderr, "denied\n");
      fflush(stderr);
      writeReport(reportPath, @"denied");
      if (exitOnFailure) exit(2);
      return;
    }
    if (settings.authorizationStatus == UNAuthorizationStatusNotDetermined) {
      fprintf(stderr, "unauthorized\n");
      fflush(stderr);
      writeReport(reportPath, @"unauthorized");
      if (exitOnFailure) exit(4);
      return;
    }
    post();
  }];
}

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    NSMutableArray<NSString *> *args = [NSMutableArray array];
    for (int i = 1; i < argc; i++) {
      [args addObject:[NSString stringWithUTF8String:argv[i]] ?: @""];
    }

    NSString *title = nil;
    NSString *subtitle = nil;
    NSString *body = nil;
    NSString *sound = nil;
    NSString *bundleId = nil;
    NSString *focusUrl = nil;
    NSString *url = nil;
    NSString *urlFile = nil;
    NSString *identifier = nil;
    NSString *locale = nil;
    NSString *clickFile = nil;
    NSString *lastUrlFile = nil;
    NSString *inboxDir = nil;
    NSString *lockFile = nil;
    NSString *simulateClick = nil;
    NSString *simulateAction = nil;
    NSString *dismissId = nil;
    NSString *reportPath = nil;
    NSString *activateNow = nil;
    BOOL daemonMode = NO;
    double timeout = 120.0;

    for (NSUInteger i = 0; i < args.count; i++) {
      NSString *value;
      if ((value = valueAfter(args, &i, @"--title")) != nil) title = value;
      else if ((value = valueAfter(args, &i, @"--subtitle")) != nil) subtitle = value;
      else if ((value = valueAfter(args, &i, @"--body")) != nil) body = value;
      else if ((value = valueAfter(args, &i, @"--sound")) != nil) sound = value;
      else if ((value = valueAfter(args, &i, @"--activate")) != nil) bundleId = value;
      else if ((value = valueAfter(args, &i, @"--focus-url")) != nil) focusUrl = value;
      else if ((value = valueAfter(args, &i, @"--url")) != nil) url = value;
      else if ((value = valueAfter(args, &i, @"--url-file")) != nil) urlFile = value;
      else if ((value = valueAfter(args, &i, @"--identifier")) != nil) identifier = value;
      else if ((value = valueAfter(args, &i, @"--locale")) != nil) locale = value;
      else if ((value = valueAfter(args, &i, @"--click-file")) != nil) clickFile = value;
      else if ((value = valueAfter(args, &i, @"--last-url-file")) != nil) lastUrlFile = value;
      else if ((value = valueAfter(args, &i, @"--inbox")) != nil) inboxDir = value;
      else if ((value = valueAfter(args, &i, @"--lock-file")) != nil) lockFile = value;
      else if ((value = valueAfter(args, &i, @"--simulate-click")) != nil) simulateClick = value;
      else if ((value = valueAfter(args, &i, @"--action")) != nil) simulateAction = value;
      else if ((value = valueAfter(args, &i, @"--dismiss")) != nil) dismissId = value;
      else if ((value = valueAfter(args, &i, @"--report")) != nil) reportPath = value;
      else if ((value = valueAfter(args, &i, @"--timeout")) != nil) timeout = [value doubleValue];
      else if ([args[i] isEqualToString:@"--activate-now"]) activateNow = @"1";
      else if ([args[i] isEqualToString:@"--daemon"]) daemonMode = YES;
    }

    // Explicit actions let the user jump to DSH or mute the noisy session for 10m.
    UNNotificationAction *openActionEn =
        [UNNotificationAction actionWithIdentifier:@"OPEN" title:@"Open DSH" options:0];
    UNNotificationAction *muteActionEn =
        [UNNotificationAction actionWithIdentifier:@"MUTE_10M" title:@"Mute session 10m" options:0];
    UNNotificationCategory *categoryEn =
        [UNNotificationCategory categoryWithIdentifier:@"DSH_OPEN"
                                              actions:@[ openActionEn, muteActionEn ]
                                    intentIdentifiers:@[]
                                              options:UNNotificationCategoryOptionNone];
    UNNotificationAction *openActionZh =
        [UNNotificationAction actionWithIdentifier:@"OPEN" title:@"打开 DSH" options:0];
    UNNotificationAction *muteActionZh =
        [UNNotificationAction actionWithIdentifier:@"MUTE_10M" title:@"静音此会话 10 分钟" options:0];
    UNNotificationCategory *categoryZh =
        [UNNotificationCategory categoryWithIdentifier:@"DSH_OPEN_ZH"
                                              actions:@[ openActionZh, muteActionZh ]
                                    intentIdentifiers:@[]
                                              options:UNNotificationCategoryOptionNone];

    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];

    DSHNotifyDelegate *delegate = [[DSHNotifyDelegate alloc] init];
    delegate.bundleId = bundleId;
    delegate.focusUrl = focusUrl;
    delegate.url = url;
    delegate.clickFile = clickFile ?: defaultClickFile();
    delegate.lastUrlFile = lastUrlFile ?: defaultLastUrlFile();
    delegate.daemonMode = daemonMode;

    // Diagnostic hook: exercise exactly the click record writer without
    // waiting for a real banner click. Never used by the delivery path.
    if ([simulateClick length] > 0) {
      [delegate reportClick:simulateClick action:simulateAction];
      return 0;
    }

    UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
    center.delegate = delegate;
    [center setNotificationCategories:[NSSet setWithObjects:categoryEn, categoryZh, nil]];

    if ([dismissId length] > 0) {
      [center removeDeliveredNotificationsWithIdentifiers:@[ dismissId ]];
      pump(0.15);
      return 0;
    }

    if ([args containsObject:@"--status"]) {
      __block NSInteger status = -1;
      [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
        status = (NSInteger)settings.authorizationStatus;
        fprintf(stdout, "%ld\n", (long)status);
        fflush(stdout);
        exit(0);
      }];
      pump(5.0);
      fprintf(stdout, "-1\n");
      return 1;
    }

    if ([args containsObject:@"--request"]) {
      [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound)
                            completionHandler:^(BOOL granted, NSError *error) {
        writeReport(reportPath, granted ? @"granted" : @"denied");
        fprintf(stdout, granted ? "granted\n" : "denied\n");
        fflush(stdout);
        exit(granted ? 0 : 2);
      }];
      pump(60.0);
      writeReport(reportPath, @"pending");
      return 1;
    }

    // Single-instance on-demand daemon: acquire an exclusive flock on lockFile,
    // drain JSON command files from inboxDir, and exit after idle timeout.
    if (daemonMode) {
      NSFileManager *fm = [NSFileManager defaultManager];
      NSString *spool = [inboxDir length] > 0 ? inboxDir : defaultInboxDir();
      NSString *lockPath = [lockFile length] > 0 ? lockFile : defaultLockFile();
      [fm createDirectoryAtPath:spool
          withIntermediateDirectories:YES
                           attributes:@{ NSFilePosixPermissions : @(0700) }
                                error:nil];
      [fm createDirectoryAtPath:[lockPath stringByDeletingLastPathComponent]
          withIntermediateDirectories:YES
                           attributes:nil
                                error:nil];

      int lockFd = open(lockPath.fileSystemRepresentation, O_CREAT | O_RDWR, 0600);
      if (lockFd < 0 || flock(lockFd, LOCK_EX | LOCK_NB) != 0) {
        if (lockFd >= 0) close(lockFd);
        return 0;
      }

      [NSApp finishLaunching];

      atomic_store(&gDaemonLastActivity, CFAbsoluteTimeGetCurrent());
      double idleLimit = timeout > 0.5 ? timeout : 120.0;
      delegate.onActivity = ^{
        atomic_store(&gDaemonLastActivity, CFAbsoluteTimeGetCurrent());
      };

      void (^drainInbox)(void) = ^{
        NSArray<NSString *> *entries = [fm contentsOfDirectoryAtPath:spool error:nil];
        if ([entries count] == 0) return;
        NSArray<NSString *> *sorted = [entries sortedArrayUsingSelector:@selector(compare:)];
        for (NSString *name in sorted) {
          if (![name hasSuffix:@".json"]) continue;
          NSString *fullPath = [spool stringByAppendingPathComponent:name];
          NSData *data = [NSData dataWithContentsOfFile:fullPath];
          [fm removeItemAtPath:fullPath error:nil];
          if (data == nil) continue;
          atomic_store(&gDaemonLastActivity, CFAbsoluteTimeGetCurrent());
          id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
          if (![parsed isKindOfClass:[NSDictionary class]]) continue;
          NSDictionary *cmd = (NSDictionary *)parsed;
          NSString *type = stringField(cmd, @"type");
          NSString *cmdReport = stringField(cmd, @"report");
          if ([type isEqualToString:@"ping"]) {
            writeReport(cmdReport, @"ok");
          } else if ([type isEqualToString:@"shutdown"]) {
            writeReport(cmdReport, @"ok");
            flock(lockFd, LOCK_UN);
            close(lockFd);
            exit(0);
          } else if ([type isEqualToString:@"dismiss"]) {
            NSString *idToDismiss = stringField(cmd, @"identifier");
            if ([idToDismiss length] > 0) {
              [center removeDeliveredNotificationsWithIdentifiers:@[ idToDismiss ]];
            }
            writeReport(cmdReport, @"ok");
          } else if ([type isEqualToString:@"post"]) {
            double createdAtMs = numberField(cmd, @"createdAt");
            double nowMs = [[NSDate date] timeIntervalSince1970] * 1000.0;
            if (createdAtMs > 0.0 && (nowMs - createdAtMs) > 60000.0) {
              writeReport(cmdReport, @"error expired");
              continue;
            }
            NSString *cmdClickFile = stringField(cmd, @"clickFile");
            if ([cmdClickFile length] > 0) delegate.clickFile = cmdClickFile;
            postNotificationRequest(
                center,
                delegate,
                stringField(cmd, @"title"),
                stringField(cmd, @"subtitle"),
                stringField(cmd, @"body"),
                stringField(cmd, @"sound"),
                stringField(cmd, @"bundleId"),
                stringField(cmd, @"focusUrl"),
                stringField(cmd, @"url"),
                stringField(cmd, @"identifier"),
                stringField(cmd, @"locale"),
                cmdReport,
                NO);
          }
        }
      };

      int inboxFd = open(spool.fileSystemRepresentation, O_EVTONLY);
      dispatch_source_t watcher = nil;
      if (inboxFd >= 0) {
        watcher = dispatch_source_create(DISPATCH_SOURCE_TYPE_VNODE, (uintptr_t)inboxFd,
                                         DISPATCH_VNODE_WRITE, dispatch_get_main_queue());
        dispatch_source_set_event_handler(watcher, ^{
          drainInbox();
        });
        dispatch_source_set_cancel_handler(watcher, ^{
          close(inboxFd);
        });
        dispatch_resume(watcher);
      }

      drainInbox();
      while ((CFAbsoluteTimeGetCurrent() - atomic_load(&gDaemonLastActivity)) < idleLimit) {
        [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.2]];
        drainInbox();
      }
      if (watcher != nil) dispatch_source_cancel(watcher);
      flock(lockFd, LOCK_UN);
      close(lockFd);
      return 0;
    }

    // A click that arrives after the posting/daemon process exited launches this
    // app without delivery flags (macOS may still pass system arguments). Recover
    // the last persisted web GUI URL when DSH desktop is not running.
    BOOL hasDeliveryArgs = ([title length] > 0 || [body length] > 0 || [reportPath length] > 0);
    if (!hasDeliveryArgs && activateNow == nil) {
      delegate.bundleId = bundleId ?: kDefaultBundleId;
      NSString *recoveredUrl = [url length] > 0 ? url : loadLastUrl(delegate.lastUrlFile);
      BOOL desktopRunning =
          [[NSRunningApplication runningApplicationsWithBundleIdentifier:delegate.bundleId] count] > 0;
      delegate.url = recoveredUrl;
      delegate.focusUrl = (!desktopRunning && [recoveredUrl length] > 0) ? nil : @"dsh://open";
      // The system launches this app to deliver the click on a banner whose
      // posting process already exited. Wait for that response; the delegate
      // activates DSH. If no response arrives (plain `open`), fall back to an
      // activation so the launch still does something useful.
      pump(2.0);
      [delegate activateTarget];
      pump(0.3);
      return 0;
    }

    if (activateNow != nil) {
      delegate.bundleId = bundleId ?: kDefaultBundleId;
      delegate.focusUrl = focusUrl ?: @"dsh://open";
      if ([delegate.url length] == 0) delegate.url = loadLastUrl(delegate.lastUrlFile);
      [delegate activateTarget];
      pump(0.3);
      return 0;
    }

    // The web GUI URL carries the session token. Prefer a 0600 temp file so
    // the credential crosses LaunchServices without sitting in argv; delete it
    // immediately after reading.
    if ([url length] == 0 && [urlFile length] > 0) {
      NSString *fromFile = [NSString stringWithContentsOfFile:urlFile encoding:NSUTF8StringEncoding error:nil];
      [[NSFileManager defaultManager] removeItemAtPath:urlFile error:nil];
      NSString *trimmed = [fromFile stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
      if ([trimmed length] > 0) {
        url = trimmed;
        delegate.url = url;
      }
    }
    if ([url length] == 0) {
      const char *fromEnvironment = getenv("DSH_NOTIFY_URL");
      if (fromEnvironment != NULL && fromEnvironment[0] != '\0') {
        url = [NSString stringWithUTF8String:fromEnvironment];
        delegate.url = url;
      }
    }

    postNotificationRequest(
        center,
        delegate,
        title,
        subtitle,
        body,
        sound,
        bundleId,
        focusUrl,
        url,
        identifier,
        locale,
        reportPath,
        YES);

    pump(timeout);
  }
  return 0;
}
