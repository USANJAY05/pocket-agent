#import "PocketAudio.h"
#import <AVFoundation/AVFoundation.h>
#import <Photos/Photos.h>
#import <Speech/Speech.h>
#import <Contacts/Contacts.h>
#import <EventKit/EventKit.h>
#import <CoreMotion/CoreMotion.h>
#import <CoreLocation/CoreLocation.h>
#import <UserNotifications/UserNotifications.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <ReplayKit/ReplayKit.h>
#import <React/RCTUtils.h>
#import <UIKit/UIKit.h>
#import <stdint.h>
#import <math.h>
#import <string.h>

static const float PocketLiveInputGain = 4.0f;
static const float PocketLiveOutputGain = 3.0f;

static NSString *PocketAudioFormatName(AVAudioCommonFormat format)
{
  switch (format) {
    case AVAudioPCMFormatFloat32: return @"float32";
    case AVAudioPCMFormatFloat64: return @"float64";
    case AVAudioPCMFormatInt16: return @"int16";
    case AVAudioPCMFormatInt32: return @"int32";
    default: return @"other";
  }
}

static double PocketAudioRMSLevel(AVAudioPCMBuffer *buffer, NSUInteger *sampleCountOut, NSUInteger *byteCountOut, double *rawRMSOut)
{
  if (sampleCountOut) *sampleCountOut = 0;
  if (byteCountOut) *byteCountOut = 0;
  if (rawRMSOut) *rawRMSOut = 0.0;
  if (!buffer || buffer.frameLength == 0) return 0.0;
  AudioBufferList *audioBuffers = buffer.audioBufferList;
  if (!audioBuffers || audioBuffers->mNumberBuffers == 0) return 0.0;

  double sum = 0.0;
  NSUInteger sampleCount = 0;
  NSUInteger byteCount = 0;
  for (UInt32 bufferIndex = 0; bufferIndex < audioBuffers->mNumberBuffers; bufferIndex++) {
    const AudioBuffer *audioBuffer = &audioBuffers->mBuffers[bufferIndex];
    byteCount += audioBuffer->mDataByteSize;
    if (!audioBuffer->mData || audioBuffer->mDataByteSize == 0) continue;

    switch (buffer.format.commonFormat) {
      case AVAudioPCMFormatFloat32: {
        const float *samples = (const float *)audioBuffer->mData;
        NSUInteger count = audioBuffer->mDataByteSize / sizeof(float);
        for (NSUInteger i = 0; i < count; i++) {
          double value = isfinite(samples[i]) ? samples[i] : 0.0;
          value = MAX(-1.0, MIN(1.0, value));
          sum += value * value;
        }
        sampleCount += count;
        break;
      }
      case AVAudioPCMFormatFloat64: {
        const double *samples = (const double *)audioBuffer->mData;
        NSUInteger count = audioBuffer->mDataByteSize / sizeof(double);
        for (NSUInteger i = 0; i < count; i++) {
          double value = isfinite(samples[i]) ? samples[i] : 0.0;
          value = MAX(-1.0, MIN(1.0, value));
          sum += value * value;
        }
        sampleCount += count;
        break;
      }
      case AVAudioPCMFormatInt16: {
        const int16_t *samples = (const int16_t *)audioBuffer->mData;
        NSUInteger count = audioBuffer->mDataByteSize / sizeof(int16_t);
        for (NSUInteger i = 0; i < count; i++) {
          double value = (double)samples[i] / 32768.0;
          sum += value * value;
        }
        sampleCount += count;
        break;
      }
      case AVAudioPCMFormatInt32: {
        const int32_t *samples = (const int32_t *)audioBuffer->mData;
        NSUInteger count = audioBuffer->mDataByteSize / sizeof(int32_t);
        for (NSUInteger i = 0; i < count; i++) {
          double value = (double)samples[i] / 2147483648.0;
          sum += value * value;
        }
        sampleCount += count;
        break;
      }
      default:
        break;
    }
  }
  if (sampleCountOut) *sampleCountOut = sampleCount;
  if (byteCountOut) *byteCountOut = byteCount;
  if (sampleCount == 0) return 0.0;
  double rawRMS = sqrt(sum / (double)sampleCount);
  if (rawRMSOut) *rawRMSOut = rawRMS;
  return MIN(1.0, rawRMS * 4.0);
}

@interface PocketAudio () <UIImagePickerControllerDelegate, UINavigationControllerDelegate, UIDocumentPickerDelegate, AVSpeechSynthesizerDelegate, AVAudioRecorderDelegate, CLLocationManagerDelegate, RPPreviewViewControllerDelegate>
@property(nonatomic, strong) AVAudioEngine *engine;
@property(nonatomic, strong) AVAudioPlayerNode *player;
@property(nonatomic, assign) float playbackGain;
@property(nonatomic, assign) float liveOutputMultiplier;
@property(atomic, assign) NSUInteger pendingPlaybackBuffers;
@property(atomic, assign) NSUInteger echoSuppressedFrames;
@property(nonatomic, assign) NSTimeInterval lastEchoReportAt;
@property(nonatomic, strong) AVAudioFormat *captureFormat;
@property(nonatomic, strong) AVAudioConverter *converter;
@property(nonatomic, strong) NSMutableData *pendingPCM;
@property(nonatomic, assign) NSUInteger tapBufferCount;
@property(nonatomic, assign) NSUInteger convertedBufferCount;
@property(nonatomic, assign) NSUInteger convertedFrameCount;
@property(nonatomic, assign) NSUInteger emittedFrameCount;
@property(nonatomic, assign) NSUInteger conversionErrorCount;
@property(nonatomic, assign) NSUInteger emptyConversionCount;
@property(nonatomic, assign) double lastInputLevel;
@property(nonatomic, strong) UIImagePickerController *imagePicker;
@property(nonatomic, copy) NSString *cameraCaptureMode;
@property(nonatomic, strong) UIDocumentPickerViewController *documentPicker;
@property(nonatomic, copy) RCTPromiseResolveBlock pickerResolve;
@property(nonatomic, copy) RCTPromiseRejectBlock pickerReject;
@property(nonatomic, strong) AVSpeechSynthesizer *speechSynthesizer;
@property(nonatomic, assign) BOOL exportingBackup;
@property(nonatomic, assign) BOOL pickingAttachments;
@property(nonatomic, assign) BOOL capturing;
@property(nonatomic, strong) AVAudioEngine *dictationEngine;
@property(nonatomic, strong) AVAudioRecorder *audioRecorder;
@property(nonatomic, strong) NSURL *audioRecordingURL;
@property(nonatomic, assign) BOOL audioRecordingStopRequested;
@property(nonatomic, strong) SFSpeechRecognizer *speechRecognizer;
@property(nonatomic, strong) SFSpeechAudioBufferRecognitionRequest *speechRequest;
@property(nonatomic, strong) SFSpeechRecognitionTask *speechTask;
@property(nonatomic, assign) BOOL dictating;
@property(nonatomic, assign) NSTimeInterval lastDictationMeterAt;
@property(nonatomic, strong) CNContactStore *contactStore;
@property(nonatomic, strong) EKEventStore *eventStore;
@property(nonatomic, strong) CMPedometer *pedometer;
@property(nonatomic, strong) CLLocationManager *locationManager;
@property(nonatomic, strong) RPPreviewViewController *screenRecordingPreview;
@property(nonatomic, strong) UIAlertController *memoryPairAlert;
@property(nonatomic, strong) UIAlertAction *memoryPairSaveAction;
@property(nonatomic, copy) RCTPromiseResolveBlock locationResolve;
@property(nonatomic, copy) RCTPromiseRejectBlock locationReject;
@end

static NSURL *PocketDataDirectory(void)
{
  NSArray *paths = [[NSFileManager defaultManager] URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask];
  NSURL *directory = [[paths firstObject] URLByAppendingPathComponent:@"Morrow" isDirectory:YES];
  [[NSFileManager defaultManager] createDirectoryAtURL:directory withIntermediateDirectories:YES attributes:nil error:nil];
  return directory;
}

static NSArray<id> *PocketContactKeys(void)
{
  return @[CNContactIdentifierKey, CNContactGivenNameKey, CNContactFamilyNameKey,
           CNContactPhoneNumbersKey, CNContactEmailAddressesKey];
}

static NSDictionary *PocketContactDictionary(CNContact *contact)
{
  NSMutableArray *phones = [NSMutableArray array];
  for (CNLabeledValue<CNPhoneNumber *> *item in contact.phoneNumbers)
    if (item.value.stringValue) [phones addObject:item.value.stringValue];
  NSMutableArray *emails = [NSMutableArray array];
  for (CNLabeledValue<NSString *> *item in contact.emailAddresses)
    if (item.value) [emails addObject:item.value];
  NSString *name = [[@[contact.givenName ?: @"", contact.familyName ?: @""]
                     componentsJoinedByString:@" "] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
  return @{@"id": contact.identifier ?: @"", @"name": name,
           @"givenName": contact.givenName ?: @"", @"familyName": contact.familyName ?: @"",
           @"phones": phones, @"emails": emails};
}

static NSDate *PocketDateFromString(NSString *value)
{
  if (![value isKindOfClass:[NSString class]] || !value.length) return nil;
  NSISO8601DateFormatter *formatter = [NSISO8601DateFormatter new];
  NSDate *date = [formatter dateFromString:value];
  if (!date) {
    formatter.formatOptions = NSISO8601DateFormatWithInternetDateTime | NSISO8601DateFormatWithFractionalSeconds;
    date = [formatter dateFromString:value];
  }
  return date;
}

static NSString *PocketContactAccessName(CNAuthorizationStatus status)
{
  switch (status) {
    case CNAuthorizationStatusNotDetermined: return @"Not requested";
    case CNAuthorizationStatusRestricted: return @"Restricted by iOS";
    case CNAuthorizationStatusDenied: return @"Denied in iOS Settings";
    case CNAuthorizationStatusAuthorized: return @"Allowed";
    default: return @"Limited or unknown";
  }
  return @"Unknown";
}

static NSString *PocketEventAccessName(EKAuthorizationStatus status)
{
  if (@available(iOS 17.0, *)) {
    if (status == EKAuthorizationStatusFullAccess) return @"Allowed";
    if (status == EKAuthorizationStatusWriteOnly) return @"Write-only";
  }
  switch (status) {
    case EKAuthorizationStatusNotDetermined: return @"Not requested";
    case EKAuthorizationStatusRestricted: return @"Restricted by iOS";
    case EKAuthorizationStatusDenied: return @"Denied in iOS Settings";
    case EKAuthorizationStatusAuthorized: return @"Allowed";
    default: return @"Unknown";
  }
  return @"Unknown";
}

static NSString *PocketLocationAccessName(CLAuthorizationStatus status)
{
  switch (status) {
    case kCLAuthorizationStatusNotDetermined: return @"Not requested";
    case kCLAuthorizationStatusRestricted: return @"Restricted by iOS";
    case kCLAuthorizationStatusDenied: return @"Denied in iOS Settings";
    case kCLAuthorizationStatusAuthorizedWhenInUse:
    case kCLAuthorizationStatusAuthorizedAlways: return @"Allowed";
    default: return @"Unknown";
  }
}

@interface PocketMCPRequest : NSObject <NSURLSessionDataDelegate>
@property(nonatomic, strong) NSMutableData *data;
@property(nonatomic, strong) NSHTTPURLResponse *response;
@property(nonatomic, strong) NSNumber *requestID;
@property(nonatomic, assign) BOOL eventStream;
@property(nonatomic, copy) RCTPromiseResolveBlock resolve;
@property(nonatomic, copy) RCTPromiseRejectBlock reject;
@end

@implementation PocketMCPRequest

- (void)resolveResponse
{
  if (!self.resolve) return;
  NSMutableDictionary *headers = [NSMutableDictionary new];
  for (id key in self.response.allHeaderFields) {
    NSString *name = [[key description] lowercaseString];
    if ([@[@"content-type", @"mcp-session-id"] containsObject:name]) {
      headers[name] = [self.response.allHeaderFields[key] description];
    }
  }
  self.resolve(@{
    @"status": @(self.response.statusCode),
    @"headers": headers,
    @"body": [[NSString alloc] initWithData:self.data encoding:NSUTF8StringEncoding] ?: @""
  });
  self.resolve = nil;
  self.reject = nil;
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task
willPerformHTTPRedirection:(NSHTTPURLResponse *)response
        newRequest:(NSURLRequest *)request completionHandler:(void (^)(NSURLRequest *))completion
{
  // Credentials are restricted to the endpoint the device owner approved.
  completion(nil);
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task
didReceiveResponse:(NSURLResponse *)response completionHandler:(void (^)(NSURLSessionResponseDisposition))completion
{
  self.response = [response isKindOfClass:NSHTTPURLResponse.class] ? (NSHTTPURLResponse *)response : nil;
  self.eventStream = [self.response.MIMEType.lowercaseString isEqualToString:@"text/event-stream"];
  completion(self.response ? NSURLSessionResponseAllow : NSURLSessionResponseCancel);
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveData:(NSData *)data
{
  if (self.data.length + data.length > 1024 * 1024) {
    self.reject(@"mcp_response_size", @"The MCP response exceeded 1 MB.", nil);
    self.reject = nil;
    self.resolve = nil;
    [task cancel];
    return;
  }
  [self.data appendData:data];
  if (!self.eventStream || !self.requestID) return;
  NSString *stream = [[NSString alloc] initWithData:self.data encoding:NSUTF8StringEncoding];
  if (!stream) return; // This chunk can end in the middle of a UTF-8 character.
  NSArray *events = [[stream stringByReplacingOccurrencesOfString:@"\r\n" withString:@"\n"] componentsSeparatedByString:@"\n\n"];
  for (NSUInteger index = 0; index + 1 < events.count; index++) {
    NSMutableArray *lines = [NSMutableArray new];
    for (NSString *line in [events[index] componentsSeparatedByString:@"\n"]) {
      if (![line hasPrefix:@"data:"]) continue;
      NSString *value = [line substringFromIndex:5];
      [lines addObject:[value hasPrefix:@" "] ? [value substringFromIndex:1] : value];
    }
    if (!lines.count) continue;
    NSData *json = [[lines componentsJoinedByString:@"\n"] dataUsingEncoding:NSUTF8StringEncoding];
    id message = [NSJSONSerialization JSONObjectWithData:json options:0 error:nil];
    if ([message isKindOfClass:NSDictionary.class] && [message[@"id"] isEqual:self.requestID]) {
      [self resolveResponse];
      [task cancel];
      return;
    }
  }
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error
{
  if (error) {
    if (self.reject) {
      NSString *message = error.code == NSURLErrorTimedOut
        ? @"The MCP server did not respond in time."
        : @"Could not connect to the MCP server over HTTPS.";
      self.reject(@"mcp_network", message, nil);
    }
  } else {
    [self resolveResponse];
  }
  [session finishTasksAndInvalidate];
}
@end

@implementation PocketAudio
RCT_EXPORT_MODULE(PocketAudio)

- (NSArray<NSString *> *)supportedEvents { return @[@"PocketAudioFrame", @"PocketSpeechFinished", @"PocketDictation", @"PocketAudioRecordingFinished"]; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }

- (void)memoryPairTextDidChange:(UITextField *)textField
{
  NSArray<UITextField *> *fields = self.memoryPairAlert.textFields;
  if (fields.count < 2) return;
  NSString *key = [fields[0].text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  NSString *value = [fields[1].text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  self.memoryPairSaveAction.enabled = key.length > 0 && value.length > 0;
}

RCT_REMAP_METHOD(promptMemoryPair,
                 promptMemoryPairWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  dispatch_async(dispatch_get_main_queue(), ^{
    UIViewController *presenter = RCTPresentedViewController();
    if (!presenter) {
      reject(@"memory_pair_presenter", @"Could not open the native memory dialog.", nil);
      return;
    }
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"Add memory key-value pair"
                                                                   message:@"Enter a key and its value."
                                                            preferredStyle:UIAlertControllerStyleAlert];
    [alert addTextFieldWithConfigurationHandler:^(UITextField *field) {
      field.placeholder = @"Key (for example, name)";
      field.autocapitalizationType = UITextAutocapitalizationTypeNone;
      field.autocorrectionType = UITextAutocorrectionTypeNo;
      field.returnKeyType = UIReturnKeyNext;
      field.clearButtonMode = UITextFieldViewModeWhileEditing;
    }];
    [alert addTextFieldWithConfigurationHandler:^(UITextField *field) {
      field.placeholder = @"Value";
      field.autocapitalizationType = UITextAutocapitalizationTypeSentences;
      field.autocorrectionType = UITextAutocorrectionTypeDefault;
      field.returnKeyType = UIReturnKeyDone;
      field.clearButtonMode = UITextFieldViewModeWhileEditing;
    }];
    __weak PocketAudio *weakSelf = self;
    for (UITextField *field in alert.textFields) {
      [field addTarget:weakSelf action:@selector(memoryPairTextDidChange:) forControlEvents:UIControlEventEditingChanged];
    }
    UIAlertAction *cancel = [UIAlertAction actionWithTitle:@"Cancel" style:UIAlertActionStyleCancel handler:^(__unused UIAlertAction *action) {
      weakSelf.memoryPairAlert = nil;
      weakSelf.memoryPairSaveAction = nil;
      resolve(@{ @"cancelled": @YES });
    }];
    UIAlertAction *save = [UIAlertAction actionWithTitle:@"Add" style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *action) {
      NSArray<UITextField *> *fields = weakSelf.memoryPairAlert.textFields;
      NSString *key = fields.count > 0 ? [fields[0].text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] : @"";
      NSString *value = fields.count > 1 ? [fields[1].text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] : @"";
      weakSelf.memoryPairAlert = nil;
      weakSelf.memoryPairSaveAction = nil;
      if (!key.length || !value.length) {
        reject(@"memory_pair_empty", @"Enter both a key and a value.", nil);
        return;
      }
      resolve(@{ @"cancelled": @NO, @"key": [key substringToIndex:MIN(key.length, 80)], @"value": [value substringToIndex:MIN(value.length, 500)] });
    }];
    save.enabled = NO;
    [alert addAction:cancel];
    [alert addAction:save];
    self.memoryPairAlert = alert;
    self.memoryPairSaveAction = save;
    [presenter presentViewController:alert animated:YES completion:nil];
  });
}

RCT_REMAP_METHOD(setVoiceSessionActive,
                 setVoiceSessionActive:(BOOL)active
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  dispatch_async(dispatch_get_main_queue(), ^{
    UIApplication.sharedApplication.idleTimerDisabled = active;
    if (active) {
      AVAudioSession *session = [AVAudioSession sharedInstance];
      NSError *error = nil;
      AVAudioSessionCategoryOptions options = AVAudioSessionCategoryOptionDefaultToSpeaker | AVAudioSessionCategoryOptionAllowBluetooth;
      if (![session setCategory:AVAudioSessionCategoryPlayAndRecord withOptions:options error:&error] ||
          ![session setMode:AVAudioSessionModeVoiceChat error:&error] ||
          ![session setActive:YES error:&error]) {
        reject(@"voice_background_audio", error.localizedDescription ?: @"Could not activate the Live audio session.", error);
        return;
      }
    }
    resolve(@YES);
  });
}

RCT_REMAP_METHOD(getBatteryStatus,
                 getBatteryStatusWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  UIDevice *device = [UIDevice currentDevice];
  device.batteryMonitoringEnabled = YES;
  NSString *state = @"unknown";
  switch (device.batteryState) {
    case UIDeviceBatteryStateCharging: state = @"charging"; break;
    case UIDeviceBatteryStateFull: state = @"full"; break;
    case UIDeviceBatteryStateUnplugged: state = @"unplugged"; break;
    default: break;
  }
  resolve(@{ @"percent": device.batteryLevel >= 0 ? @((NSInteger)round(device.batteryLevel * 100.0)) : [NSNull null], @"state": state, @"lowPowerMode": @([NSProcessInfo processInfo].lowPowerModeEnabled) });
  (void)reject;
}

RCT_REMAP_METHOD(setScreenBrightness,
                 setScreenBrightness:(double)percent
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  if (!isfinite(percent)) { reject(@"brightness", @"Brightness must be a number from 0 to 100.", nil); return; }
  double bounded = MAX(0.0, MIN(100.0, percent));
  UIScreen.mainScreen.brightness = bounded / 100.0;
  resolve(@{ @"percent": @((NSInteger)round(UIScreen.mainScreen.brightness * 100.0)) });
}

RCT_REMAP_METHOD(getScreenBrightness,
                 getScreenBrightnessWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@{ @"percent": @((NSInteger)round(UIScreen.mainScreen.brightness * 100.0)) });
  (void)reject;
}

RCT_REMAP_METHOD(getLowPowerMode,
                 getLowPowerModeWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@{ @"enabled": @([NSProcessInfo processInfo].lowPowerModeEnabled) });
  (void)reject;
}

RCT_REMAP_METHOD(getSystemVolume,
                 getSystemVolumeWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@{ @"percent": @((NSInteger)round([AVAudioSession sharedInstance].outputVolume * 100.0)) });
  (void)reject;
}

RCT_REMAP_METHOD(openSupportedApplication,
                 openSupportedApplication:(NSString *)appName
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  NSString *key = [appName.lowercaseString stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  NSDictionary<NSString *, NSString *> *urls = @{
    @"safari": @"https://www.apple.com/",
    @"maps": @"maps://",
    @"mail": @"mailto:",
    @"messages": @"sms:"
  };
  NSString *rawURL = urls[key];
  NSURL *url = rawURL ? [NSURL URLWithString:rawURL] : nil;
  if (!url) { reject(@"app_unsupported", @"Only Safari, Maps, Mail, and Messages can be opened by this connector.", nil); return; }
  [[UIApplication sharedApplication] openURL:url options:@{} completionHandler:^(BOOL success) {
    if (success) resolve(@{ @"opened": key });
    else reject(@"app_open_failed", @"iOS could not open that app on this device.", nil);
  }];
}

RCT_REMAP_METHOD(openDialer,
                 openDialer:(NSString *)phoneNumber
                 dialerResolver:(RCTPromiseResolveBlock)resolve
                 dialerRejecter:(RCTPromiseRejectBlock)reject)
{
  NSMutableString *safeNumber = [NSMutableString string];
  NSCharacterSet *allowed = [NSCharacterSet characterSetWithCharactersInString:@"0123456789+*#"];
  for (NSUInteger index = 0; index < phoneNumber.length; index++) {
    unichar character = [phoneNumber characterAtIndex:index];
    if ([allowed characterIsMember:character]) [safeNumber appendFormat:@"%C", character];
  }
  if (safeNumber.length < 3) { reject(@"dial_number", @"Provide a valid phone number to open in Phone.", nil); return; }
  NSURL *url = [NSURL URLWithString:[@"tel:" stringByAppendingString:safeNumber]];
  if (!url) { reject(@"dial_url", @"Could not prepare that phone number.", nil); return; }
  [[UIApplication sharedApplication] openURL:url options:@{} completionHandler:^(BOOL success) {
    if (success) resolve(@{ @"opened": @YES, @"requiresUserConfirmation": @YES });
    else reject(@"dial_open_failed", @"iOS could not open Phone for this number.", nil);
  }];
}

RCT_REMAP_METHOD(startAppScreenRecording,
                 startAppScreenRecordingWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  RPScreenRecorder *recorder = [RPScreenRecorder sharedRecorder];
  if (!recorder.isAvailable) { reject(@"screen_recording_unavailable", @"ReplayKit screen recording is not available right now.", nil); return; }
  if (recorder.isRecording) { resolve(@{ @"recording": @YES, @"scope": @"Packet Agent app only" }); return; }
  [recorder startRecordingWithMicrophoneEnabled:NO handler:^(NSError *error) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (error) reject(@"screen_recording_start", error.localizedDescription ?: @"Could not start in-app screen recording.", error);
      else if (!recorder.isRecording) reject(@"screen_recording_not_active", @"ReplayKit completed the request but reports that recording is not active. No recording was started.", nil);
      else resolve(@{ @"recording": @YES, @"scope": @"Packet Agent app only" });
    });
  }];
}

RCT_REMAP_METHOD(captureAppScreenshot,
                 captureAppScreenshotWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  dispatch_async(dispatch_get_main_queue(), ^{
    UIWindow *window = UIApplication.sharedApplication.keyWindow;
    UIView *view = window.rootViewController.view;
    if (!window || !view || view.bounds.size.width <= 0 || view.bounds.size.height <= 0) {
      reject(@"screenshot_unavailable", @"Packet Agent does not have a visible screen to capture.", nil);
      return;
    }
    UIGraphicsBeginImageContextWithOptions(view.bounds.size, NO, UIScreen.mainScreen.scale);
    BOOL rendered = [view drawViewHierarchyInRect:view.bounds afterScreenUpdates:NO];
    UIImage *image = UIGraphicsGetImageFromCurrentImageContext();
    UIGraphicsEndImageContext();
    if (!rendered || !image) {
      reject(@"screenshot_capture", @"iOS could not capture Packet Agent's current screen.", nil);
      return;
    }
    UIViewController *presenter = RCTPresentedViewController();
    if (!presenter) {
      reject(@"screenshot_share", @"The screenshot was captured, but iOS could not open the save/share sheet.", nil);
      return;
    }
    UIActivityViewController *sheet = [[UIActivityViewController alloc] initWithActivityItems:@[image] applicationActivities:nil];
    [presenter presentViewController:sheet animated:YES completion:^{
      resolve(@{ @"captured": @YES, @"shareSheetPresented": @YES, @"scope": @"Packet Agent app only" });
    }];
  });
}

RCT_REMAP_METHOD(stopAppScreenRecording,
                 stopAppScreenRecordingWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  RPScreenRecorder *recorder = [RPScreenRecorder sharedRecorder];
  if (!recorder.isRecording) { reject(@"screen_recording_inactive", @"Packet Agent is not currently recording its screen.", nil); return; }
  [recorder stopRecordingWithHandler:^(RPPreviewViewController *preview, NSError *error) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (error) { reject(@"screen_recording_stop", error.localizedDescription ?: @"Could not stop the screen recording.", error); return; }
      if (!preview) { resolve(@{ @"recording": @NO, @"preview": @NO }); return; }
      UIViewController *presenter = RCTPresentedViewController();
      if (!presenter) { reject(@"screen_recording_preview", @"Recording stopped, but the native preview could not be opened.", nil); return; }
      preview.previewControllerDelegate = self;
      self.screenRecordingPreview = preview;
      [presenter presentViewController:preview animated:YES completion:^{
        resolve(@{ @"recording": @NO, @"preview": @YES, @"scope": @"Packet Agent app only" });
      }];
    });
  }];
}

- (void)previewControllerDidFinish:(RPPreviewViewController *)previewController
{
  [previewController dismissViewControllerAnimated:YES completion:nil];
  if (self.screenRecordingPreview == previewController) self.screenRecordingPreview = nil;
}

RCT_REMAP_METHOD(setLiveOutputGain,
                 setLiveOutputGain:(double)multiplier
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  if (!isfinite(multiplier) || multiplier < 0.5 || multiplier > 2.0) {
    reject(@"audio_gain", @"Live playback gain must be between 0.5 and 2.0.", nil);
    return;
  }
  self.liveOutputMultiplier = (float)multiplier;
  resolve(@{ @"multiplier": @(self.liveOutputMultiplier) });
}

RCT_REMAP_METHOD(readAppState,
                 readAppStateWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  NSURL *url = [PocketDataDirectory() URLByAppendingPathComponent:@"chat-state.json"];
  NSData *data = [NSData dataWithContentsOfURL:url options:NSDataReadingMappedIfSafe error:nil];
  resolve(data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil);
  (void)reject;
}

RCT_REMAP_METHOD(writeAppState,
                 writeAppState:(NSString *)json
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  if (![json isKindOfClass:[NSString class]]) { reject(@"state", @"Invalid app state.", nil); return; }
  NSURL *url = [PocketDataDirectory() URLByAppendingPathComponent:@"chat-state.json"];
  NSError *error = nil;
  BOOL ok = [[json dataUsingEncoding:NSUTF8StringEncoding] writeToURL:url options:NSDataWritingAtomic error:&error];
  if (!ok) { reject(@"state_write", error.localizedDescription ?: @"Could not save app state.", error); return; }
  resolve(@YES);
}

RCT_REMAP_METHOD(readProviderRouting,
                 readProviderRoutingWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  NSURL *url = [PocketDataDirectory() URLByAppendingPathComponent:@"provider-routing.json"];
  NSData *data = [NSData dataWithContentsOfURL:url options:NSDataReadingMappedIfSafe error:nil];
  resolve(data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil);
  (void)reject;
}

RCT_REMAP_METHOD(writeProviderRouting,
                 writeProviderRouting:(NSString *)json
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  if (![json isKindOfClass:[NSString class]]) { reject(@"routing_state", @"Invalid provider routing state.", nil); return; }
  NSURL *url = [PocketDataDirectory() URLByAppendingPathComponent:@"provider-routing.json"];
  NSError *error = nil;
  BOOL ok = [[json dataUsingEncoding:NSUTF8StringEncoding] writeToURL:url options:NSDataWritingAtomic error:&error];
  if (!ok) { reject(@"routing_state_write", error.localizedDescription ?: @"Could not save provider routing state.", error); return; }
  resolve(@YES);
}

RCT_REMAP_METHOD(pickImage,
                 pickImageWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  if (![UIImagePickerController isSourceTypeAvailable:UIImagePickerControllerSourceTypePhotoLibrary]) {
    reject(@"photo_library", @"The photo library is not available.", nil); return;
  }
  UIViewController *presenter = RCTPresentedViewController();
  if (!presenter) { reject(@"presenter", @"Could not open Photos right now.", nil); return; }
  self.pickerResolve = resolve;
  self.pickerReject = reject;
  self.imagePicker = [UIImagePickerController new];
  self.imagePicker.sourceType = UIImagePickerControllerSourceTypePhotoLibrary;
  self.imagePicker.mediaTypes = @[@"public.image"];
  self.imagePicker.delegate = self;
  [presenter presentViewController:self.imagePicker animated:YES completion:nil];
}

RCT_REMAP_METHOD(captureCamera,
                 captureCamera:(NSString *)mode
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  NSString *captureMode = [mode.lowercaseString isEqualToString:@"video"] ? @"video" : @"photo";
  if (![UIImagePickerController isSourceTypeAvailable:UIImagePickerControllerSourceTypeCamera]) {
    reject(@"camera_unavailable", @"This device does not have an available camera.", nil);
    return;
  }
  if (self.imagePicker || self.pickerResolve) {
    reject(@"camera_busy", @"Another photo or file picker is already open.", nil);
    return;
  }
  void (^presentCamera)(void) = ^{
    UIViewController *presenter = RCTPresentedViewController();
    if (!presenter) { reject(@"camera_presenter", @"Could not open the native camera right now.", nil); return; }
    UIImagePickerController *picker = [UIImagePickerController new];
    picker.sourceType = UIImagePickerControllerSourceTypeCamera;
    picker.delegate = self;
    picker.allowsEditing = NO;
    if ([captureMode isEqualToString:@"video"]) {
      NSArray<NSString *> *mediaTypes = [UIImagePickerController availableMediaTypesForSourceType:UIImagePickerControllerSourceTypeCamera];
      if (![mediaTypes containsObject:@"public.movie"]) {
        reject(@"camera_video_unavailable", @"Video recording is not available on this device.", nil);
        return;
      }
      picker.mediaTypes = @[@"public.movie"];
      picker.cameraCaptureMode = UIImagePickerControllerCameraCaptureModeVideo;
      // Keep captured media modest for the iPhone 5s and avoid large in-memory uploads.
      picker.videoQuality = UIImagePickerControllerQualityTypeLow;
      picker.videoMaximumDuration = 20.0;
    } else {
      picker.mediaTypes = @[@"public.image"];
      picker.cameraCaptureMode = UIImagePickerControllerCameraCaptureModePhoto;
    }
    self.cameraCaptureMode = captureMode;
    self.imagePicker = picker;
    self.pickerResolve = resolve;
    self.pickerReject = reject;
    [presenter presentViewController:picker animated:YES completion:^{
      // Honor the explicit chat command after showing the native camera. Keep
      // Apple's visible controls so the user can cancel or stop the video.
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.7 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        if (self.imagePicker != picker) return;
        if ([captureMode isEqualToString:@"video"]) {
          if (![picker startVideoCapture]) {
            if (self.pickerReject) self.pickerReject(@"camera_video_start", @"The native camera could not start video capture.", nil);
            self.pickerResolve = nil; self.pickerReject = nil; self.imagePicker = nil; self.cameraCaptureMode = nil;
            [picker dismissViewControllerAnimated:YES completion:nil];
          }
        } else {
          [picker takePicture];
        }
      });
    }];
  };
  AVAuthorizationStatus cameraStatus = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo];
  if (cameraStatus == AVAuthorizationStatusDenied || cameraStatus == AVAuthorizationStatusRestricted) {
    reject(@"camera_permission", @"Camera access is disabled for Packet Agent. Allow camera access in iPhone Settings and try again.", nil);
  } else if (cameraStatus == AVAuthorizationStatusNotDetermined) {
    [AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:^(BOOL granted) {
      dispatch_async(dispatch_get_main_queue(), ^{
        if (granted) presentCamera();
        else reject(@"camera_permission", @"Camera access was not granted.", nil);
      });
    }];
  } else {
    presentCamera();
  }
}

RCT_REMAP_METHOD(pickAttachments,
                 pickAttachmentsWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  UIViewController *presenter = RCTPresentedViewController();
  if (!presenter) { reject(@"presenter", @"Could not open Files right now.", nil); return; }
  self.pickerResolve = resolve;
  self.pickerReject = reject;
  self.exportingBackup = NO;
  self.pickingAttachments = YES;
  self.documentPicker = [[UIDocumentPickerViewController alloc] initWithDocumentTypes:@[@"public.data", @"public.content", @"public.image", @"public.audio", @"public.movie", @"com.adobe.pdf", @"public.svg-image"] inMode:UIDocumentPickerModeImport];
  self.documentPicker.delegate = self;
  self.documentPicker.allowsMultipleSelection = YES;
  self.documentPicker.modalPresentationStyle = UIModalPresentationFormSheet;
  [presenter presentViewController:self.documentPicker animated:YES completion:nil];
}

RCT_REMAP_METHOD(setFlashlight,
                 setFlashlight:(BOOL)enabled
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  AVCaptureDevice *device = [AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo];
  if (!device || !device.hasTorch) {
    reject(@"torch_unavailable", @"This iPhone does not have a flashlight.", nil);
    return;
  }
  if (![device isTorchModeSupported:AVCaptureTorchModeOn] || ![device isTorchModeSupported:AVCaptureTorchModeOff]) {
    reject(@"torch_unsupported", @"The flashlight cannot be controlled right now.", nil);
    return;
  }
  NSError *error = nil;
  if (![device lockForConfiguration:&error]) {
    reject(@"torch_busy", error.localizedDescription ?: @"The flashlight is busy.", error);
    return;
  }
  if (enabled) {
    if (device.isTorchAvailable) {
      [device setTorchModeOnWithLevel:AVCaptureMaxAvailableTorchLevel error:&error];
    } else {
      error = [NSError errorWithDomain:@"PocketChatTorch" code:1 userInfo:@{NSLocalizedDescriptionKey:@"The flashlight is currently unavailable."}];
    }
  } else {
    device.torchMode = AVCaptureTorchModeOff;
  }
  [device unlockForConfiguration];
  if (error) {
    reject(@"torch_failed", error.localizedDescription ?: @"Could not change the flashlight.", error);
    return;
  }
  resolve(@YES);
}

RCT_REMAP_METHOD(getConnectorAccessStatus,
                 getConnectorAccessStatusResolver:(RCTPromiseResolveBlock)resolve
                 connectorAccessStatusRejecter:(RCTPromiseRejectBlock)reject)
{
  (void)reject;
  NSMutableDictionary *status = [@{
    @"flashlight": @"No permission prompt; iOS controls hardware availability",
    @"bluetooth": @"No Bluetooth control implemented; iOS 12 has no app switch API",
    @"wifi": @"No Wi-Fi switch implemented; iOS controls radio state",
    @"airplane": @"User controlled in Control Center or Settings",
    @"dnd": @"User controlled in Control Center or Settings",
    @"media": @"Picker only; access is limited to items you select",
    @"notes": @"Share sheet only; Notes access is not granted to this app",
    @"weather": @"Unavailable; no weather service configured",
    @"health": @"Not connected; HealthKit capability is absent",
  } mutableCopy];
  switch ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo]) {
    case AVAuthorizationStatusNotDetermined: status[@"camera"] = @"Not requested"; break;
    case AVAuthorizationStatusRestricted: status[@"camera"] = @"Restricted by iOS"; break;
    case AVAuthorizationStatusDenied: status[@"camera"] = @"Denied in iOS Settings"; break;
    case AVAuthorizationStatusAuthorized: status[@"camera"] = @"Allowed"; break;
  }
  LAContext *biometricContext = [LAContext new];
  NSError *biometricError = nil;
  status[@"touchid"] = [biometricContext canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics error:&biometricError]
    ? @"Available; confirmation happens on use"
    : (biometricError.localizedDescription ?: @"Unavailable");
  status[@"contacts"] = PocketContactAccessName([CNContactStore authorizationStatusForEntityType:CNEntityTypeContacts]);
  status[@"calendar"] = PocketEventAccessName([EKEventStore authorizationStatusForEntityType:EKEntityTypeEvent]);
  status[@"reminders"] = PocketEventAccessName([EKEventStore authorizationStatusForEntityType:EKEntityTypeReminder]);
  status[@"location"] = PocketLocationAccessName([CLLocationManager authorizationStatus]);
  switch ([CMPedometer authorizationStatus]) {
    case CMAuthorizationStatusNotDetermined: status[@"steps"] = @"Not requested"; break;
    case CMAuthorizationStatusRestricted: status[@"steps"] = @"Restricted by iOS"; break;
    case CMAuthorizationStatusDenied: status[@"steps"] = @"Denied in iOS Settings"; break;
    case CMAuthorizationStatusAuthorized: status[@"steps"] = @"Allowed"; break;
    default: status[@"steps"] = @"Unknown"; break;
  }
  switch ([SFSpeechRecognizer authorizationStatus]) {
    case SFSpeechRecognizerAuthorizationStatusNotDetermined: status[@"speech"] = @"Not requested"; break;
    case SFSpeechRecognizerAuthorizationStatusDenied: status[@"speech"] = @"Denied in iOS Settings"; break;
    case SFSpeechRecognizerAuthorizationStatusRestricted: status[@"speech"] = @"Restricted by iOS"; break;
    case SFSpeechRecognizerAuthorizationStatusAuthorized: status[@"speech"] = @"Allowed"; break;
    default: status[@"speech"] = @"Unknown"; break;
  }
  AVAudioSessionRecordPermission microphonePermission = [AVAudioSession sharedInstance].recordPermission;
  switch (microphonePermission) {
    case AVAudioSessionRecordPermissionUndetermined: status[@"microphone"] = @"Not requested"; break;
    case AVAudioSessionRecordPermissionDenied: status[@"microphone"] = @"Denied in iOS Settings"; break;
    case AVAudioSessionRecordPermissionGranted: status[@"microphone"] = @"Allowed"; break;
    default: status[@"microphone"] = @"Unknown"; break;
  }
  [[UNUserNotificationCenter currentNotificationCenter] getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
    switch (settings.authorizationStatus) {
      case UNAuthorizationStatusNotDetermined: status[@"notifications"] = @"Not requested"; break;
      case UNAuthorizationStatusDenied: status[@"notifications"] = @"Denied in iOS Settings"; break;
      case UNAuthorizationStatusAuthorized:
      case UNAuthorizationStatusProvisional: status[@"notifications"] = @"Allowed"; break;
      default: status[@"notifications"] = @"Unknown"; break;
    }
    resolve(status);
  }];
}

RCT_REMAP_METHOD(searchContacts,
                 searchContacts:(NSString *)query
                 contactsResolver:(RCTPromiseResolveBlock)resolve
                 contactsRejecter:(RCTPromiseRejectBlock)reject)
{
  CNContactStore *store = self.contactStore ?: (self.contactStore = [CNContactStore new]);
  [store requestAccessForEntityType:CNEntityTypeContacts completionHandler:^(BOOL granted, NSError *error) {
    if (!granted) { reject(@"contacts_denied", error.localizedDescription ?: @"Contacts access was not granted.", error); return; }
    NSError *fetchError = nil;
    NSPredicate *predicate = [CNContact predicateForContactsMatchingName:query ?: @""];
    NSArray<CNContact *> *contacts = [store unifiedContactsMatchingPredicate:predicate keysToFetch:PocketContactKeys() error:&fetchError];
    if (fetchError) { reject(@"contacts_read", fetchError.localizedDescription, fetchError); return; }
    NSMutableArray *result = [NSMutableArray array];
    for (CNContact *contact in contacts) [result addObject:PocketContactDictionary(contact)];
    resolve(result);
  }];
}

RCT_REMAP_METHOD(createContact,
                 createContact:(NSDictionary *)fields
                 createContactResolver:(RCTPromiseResolveBlock)resolve
                 createContactRejecter:(RCTPromiseRejectBlock)reject)
{
  CNContactStore *store = self.contactStore ?: (self.contactStore = [CNContactStore new]);
  [store requestAccessForEntityType:CNEntityTypeContacts completionHandler:^(BOOL granted, NSError *error) {
    if (!granted) { reject(@"contacts_denied", error.localizedDescription ?: @"Contacts access was not granted.", error); return; }
    CNMutableContact *contact = [CNMutableContact new];
    contact.givenName = [fields[@"givenName"] isKindOfClass:[NSString class]] ? fields[@"givenName"] : @"";
    contact.familyName = [fields[@"familyName"] isKindOfClass:[NSString class]] ? fields[@"familyName"] : @"";
    NSString *phone = [fields[@"phone"] isKindOfClass:[NSString class]] ? fields[@"phone"] : @"";
    NSString *email = [fields[@"email"] isKindOfClass:[NSString class]] ? fields[@"email"] : @"";
    if (phone.length) contact.phoneNumbers = @[[CNLabeledValue labeledValueWithLabel:CNLabelPhoneNumberMain value:[CNPhoneNumber phoneNumberWithStringValue:phone]]];
    if (email.length) contact.emailAddresses = @[[CNLabeledValue labeledValueWithLabel:CNLabelWork value:email]];
    CNSaveRequest *request = [CNSaveRequest new];
    [request addContact:contact toContainerWithIdentifier:nil];
    NSError *saveError = nil;
    if (![store executeSaveRequest:request error:&saveError]) { reject(@"contacts_write", saveError.localizedDescription ?: @"Could not create contact.", saveError); return; }
    resolve(PocketContactDictionary(contact));
  }];
}

RCT_REMAP_METHOD(updateContact,
                 updateContact:(NSString *)identifier fields:(NSDictionary *)fields
                 updateContactResolver:(RCTPromiseResolveBlock)resolve
                 updateContactRejecter:(RCTPromiseRejectBlock)reject)
{
  CNContactStore *store = self.contactStore ?: (self.contactStore = [CNContactStore new]);
  [store requestAccessForEntityType:CNEntityTypeContacts completionHandler:^(BOOL granted, NSError *error) {
    if (!granted) { reject(@"contacts_denied", error.localizedDescription ?: @"Contacts access was not granted.", error); return; }
    NSError *fetchError = nil;
    CNContact *source = [store unifiedContactWithIdentifier:identifier keysToFetch:PocketContactKeys() error:&fetchError];
    if (!source && identifier.length) {
      NSArray<CNContact *> *matches = [store unifiedContactsMatchingPredicate:[CNContact predicateForContactsMatchingName:identifier] keysToFetch:PocketContactKeys() error:&fetchError];
      if (matches.count == 1) source = matches.firstObject;
      else if (matches.count > 1) { reject(@"contact_ambiguous", @"More than one contact matches that name. Search contacts and use a more specific name.", nil); return; }
    }
    if (!source) { reject(@"contact_missing", fetchError.localizedDescription ?: @"Contact was not found.", fetchError); return; }
    CNMutableContact *contact = [source mutableCopy];
    if ([fields[@"givenName"] isKindOfClass:[NSString class]]) contact.givenName = fields[@"givenName"];
    if ([fields[@"familyName"] isKindOfClass:[NSString class]]) contact.familyName = fields[@"familyName"];
    if ([fields[@"phone"] isKindOfClass:[NSString class]]) contact.phoneNumbers = [fields[@"phone"] length] ? @[[CNLabeledValue labeledValueWithLabel:CNLabelPhoneNumberMain value:[CNPhoneNumber phoneNumberWithStringValue:fields[@"phone"]]]] : @[];
    if ([fields[@"email"] isKindOfClass:[NSString class]]) contact.emailAddresses = [fields[@"email"] length] ? @[[CNLabeledValue labeledValueWithLabel:CNLabelWork value:fields[@"email"]]] : @[];
    CNSaveRequest *request = [CNSaveRequest new];
    [request updateContact:contact];
    NSError *saveError = nil;
    if (![store executeSaveRequest:request error:&saveError]) { reject(@"contacts_write", saveError.localizedDescription ?: @"Could not update contact.", saveError); return; }
    resolve(PocketContactDictionary(contact));
  }];
}

RCT_REMAP_METHOD(deleteContact,
                 deleteContact:(NSString *)identifier confirmed:(BOOL)confirmed
                 deleteContactResolver:(RCTPromiseResolveBlock)resolve
                 deleteContactRejecter:(RCTPromiseRejectBlock)reject)
{
  if (!confirmed) { reject(@"confirmation_required", @"Confirm contact deletion in the app before continuing.", nil); return; }
  CNContactStore *store = self.contactStore ?: (self.contactStore = [CNContactStore new]);
  [store requestAccessForEntityType:CNEntityTypeContacts completionHandler:^(BOOL granted, NSError *error) {
    if (!granted) { reject(@"contacts_denied", error.localizedDescription ?: @"Contacts access was not granted.", error); return; }
    NSError *fetchError = nil;
    CNContact *source = [store unifiedContactWithIdentifier:identifier keysToFetch:PocketContactKeys() error:&fetchError];
    if (!source && identifier.length) {
      NSArray<CNContact *> *matches = [store unifiedContactsMatchingPredicate:[CNContact predicateForContactsMatchingName:identifier] keysToFetch:PocketContactKeys() error:&fetchError];
      if (matches.count == 1) source = matches.firstObject;
      else if (matches.count > 1) { reject(@"contact_ambiguous", @"More than one contact matches that name. Search contacts and use a more specific name.", nil); return; }
    }
    if (!source) { reject(@"contact_missing", fetchError.localizedDescription ?: @"Contact was not found.", fetchError); return; }
    CNSaveRequest *request = [CNSaveRequest new];
    [request deleteContact:[source mutableCopy]];
    NSError *saveError = nil;
    if (![store executeSaveRequest:request error:&saveError]) { reject(@"contacts_delete", saveError.localizedDescription ?: @"Could not delete contact.", saveError); return; }
    resolve(@YES);
  }];
}

RCT_REMAP_METHOD(listCalendarEvents,
                 listCalendarEventsFrom:(NSString *)from to:(NSString *)to
                 calendarResolver:(RCTPromiseResolveBlock)resolve
                 calendarRejecter:(RCTPromiseRejectBlock)reject)
{
  EKEventStore *store = self.eventStore ?: (self.eventStore = [EKEventStore new]);
  [store requestAccessToEntityType:EKEntityTypeEvent completion:^(BOOL granted, NSError *error) {
    if (!granted) { reject(@"calendar_denied", error.localizedDescription ?: @"Calendar access was not granted.", error); return; }
    NSCalendar *calendar = [NSCalendar currentCalendar];
    NSDate *today = [calendar startOfDayForDate:[NSDate date]];
    NSDateComponents *monthWindow = [NSDateComponents new];
    monthWindow.day = 30;
    NSDate *start = PocketDateFromString(from) ?: today;
    NSDate *end = PocketDateFromString(to) ?: [calendar dateByAddingComponents:monthWindow toDate:start options:0];
    if ([end compare:start] != NSOrderedDescending) { reject(@"calendar_range", @"Calendar end date must be later than start date.", nil); return; }
    NSArray<EKEvent *> *events = [store eventsMatchingPredicate:[store predicateForEventsWithStartDate:start endDate:end calendars:nil]];
    NSMutableArray *result = [NSMutableArray array];
    for (EKEvent *event in events) [result addObject:@{@"id": event.eventIdentifier ?: @"", @"title": event.title ?: @"", @"start": event.startDate ? [[NSISO8601DateFormatter new] stringFromDate:event.startDate] : @"", @"end": event.endDate ? [[NSISO8601DateFormatter new] stringFromDate:event.endDate] : @"", @"notes": event.notes ?: @""}];
    resolve(result);
  }];
}

RCT_REMAP_METHOD(createCalendarEvent,
                 createCalendarEvent:(NSDictionary *)fields
                 createEventResolver:(RCTPromiseResolveBlock)resolve
                 createEventRejecter:(RCTPromiseRejectBlock)reject)
{
  EKEventStore *store = self.eventStore ?: (self.eventStore = [EKEventStore new]);
  [store requestAccessToEntityType:EKEntityTypeEvent completion:^(BOOL granted, NSError *error) {
    if (!granted) { reject(@"calendar_denied", error.localizedDescription ?: @"Calendar access was not granted.", error); return; }
    NSDate *start = PocketDateFromString(fields[@"start"]);
    NSDate *end = PocketDateFromString(fields[@"end"]);
    if (!start || !end || [end compare:start] != NSOrderedDescending) { reject(@"calendar_date", @"Provide valid start and end dates; the end must be later.", nil); return; }
    EKEvent *event = [EKEvent eventWithEventStore:store];
    event.title = [fields[@"title"] isKindOfClass:[NSString class]] ? fields[@"title"] : @"Untitled event";
    event.startDate = start; event.endDate = end;
    event.notes = [fields[@"notes"] isKindOfClass:[NSString class]] ? fields[@"notes"] : nil;
    event.calendar = store.defaultCalendarForNewEvents;
    NSError *saveError = nil;
    if (![store saveEvent:event span:EKSpanThisEvent commit:YES error:&saveError]) { reject(@"calendar_write", saveError.localizedDescription ?: @"Could not create event.", saveError); return; }
    resolve(@{@"id": event.eventIdentifier ?: @"", @"title": event.title ?: @"", @"start": [[NSISO8601DateFormatter new] stringFromDate:event.startDate], @"end": [[NSISO8601DateFormatter new] stringFromDate:event.endDate]});
  }];
}

RCT_REMAP_METHOD(updateCalendarEvent,
                 updateCalendarEvent:(NSString *)identifier fields:(NSDictionary *)fields
                 updateEventResolver:(RCTPromiseResolveBlock)resolve
                 updateEventRejecter:(RCTPromiseRejectBlock)reject)
{
  EKEventStore *store = self.eventStore ?: (self.eventStore = [EKEventStore new]);
  [store requestAccessToEntityType:EKEntityTypeEvent completion:^(BOOL granted, NSError *error) {
    if (!granted) { reject(@"calendar_denied", error.localizedDescription ?: @"Calendar access was not granted.", error); return; }
    EKEvent *event = [store eventWithIdentifier:identifier];
    if (!event && identifier.length) {
      NSDate *now = [NSDate date];
      NSArray<EKEvent *> *matches = [store eventsMatchingPredicate:[store predicateForEventsWithStartDate:[now dateByAddingTimeInterval:-315360000] endDate:[now dateByAddingTimeInterval:315360000] calendars:nil]];
      NSMutableArray<EKEvent *> *sameTitle = [NSMutableArray array];
      for (EKEvent *candidate in matches) if ([candidate.title caseInsensitiveCompare:identifier] == NSOrderedSame) [sameTitle addObject:candidate];
      if (sameTitle.count == 1) event = sameTitle.firstObject;
      else if (sameTitle.count > 1) { reject(@"event_ambiguous", @"More than one event has that title. Use a narrower title or date.", nil); return; }
    }
    if (!event) { reject(@"event_missing", @"Calendar event was not found.", nil); return; }
    if ([fields[@"title"] isKindOfClass:[NSString class]]) event.title = fields[@"title"];
    NSDate *start = PocketDateFromString(fields[@"start"]);
    NSDate *end = PocketDateFromString(fields[@"end"]);
    if (start) event.startDate = start;
    if (end) event.endDate = end;
    if ([fields[@"notes"] isKindOfClass:[NSString class]]) event.notes = fields[@"notes"];
    if ([event.endDate compare:event.startDate] != NSOrderedDescending) { reject(@"calendar_date", @"Event end date must be later than its start date.", nil); return; }
    NSError *saveError = nil;
    if (![store saveEvent:event span:EKSpanThisEvent commit:YES error:&saveError]) { reject(@"calendar_write", saveError.localizedDescription ?: @"Could not update event.", saveError); return; }
    resolve(@{@"id": event.eventIdentifier ?: @"", @"title": event.title ?: @"", @"start": [[NSISO8601DateFormatter new] stringFromDate:event.startDate], @"end": [[NSISO8601DateFormatter new] stringFromDate:event.endDate]});
  }];
}

RCT_REMAP_METHOD(deleteCalendarEvent,
                 deleteCalendarEvent:(NSString *)identifier confirmed:(BOOL)confirmed
                 deleteEventResolver:(RCTPromiseResolveBlock)resolve
                 deleteEventRejecter:(RCTPromiseRejectBlock)reject)
{
  if (!confirmed) { reject(@"confirmation_required", @"Confirm calendar event deletion in the app before continuing.", nil); return; }
  EKEventStore *store = self.eventStore ?: (self.eventStore = [EKEventStore new]);
  [store requestAccessToEntityType:EKEntityTypeEvent completion:^(BOOL granted, NSError *error) {
    if (!granted) { reject(@"calendar_denied", error.localizedDescription ?: @"Calendar access was not granted.", error); return; }
    EKEvent *event = [store eventWithIdentifier:identifier];
    if (!event && identifier.length) {
      NSDate *now = [NSDate date];
      NSArray<EKEvent *> *matches = [store eventsMatchingPredicate:[store predicateForEventsWithStartDate:[now dateByAddingTimeInterval:-315360000] endDate:[now dateByAddingTimeInterval:315360000] calendars:nil]];
      NSMutableArray<EKEvent *> *sameTitle = [NSMutableArray array];
      for (EKEvent *candidate in matches) if ([candidate.title caseInsensitiveCompare:identifier] == NSOrderedSame) [sameTitle addObject:candidate];
      if (sameTitle.count == 1) event = sameTitle.firstObject;
      else if (sameTitle.count > 1) { reject(@"event_ambiguous", @"More than one event has that title. Use a narrower title or date.", nil); return; }
    }
    if (!event) { reject(@"event_missing", @"Calendar event was not found.", nil); return; }
    NSError *removeError = nil;
    if (![store removeEvent:event span:EKSpanThisEvent commit:YES error:&removeError]) { reject(@"calendar_delete", removeError.localizedDescription ?: @"Could not delete event.", removeError); return; }
    resolve(@YES);
  }];
}

RCT_REMAP_METHOD(listReminders,
                 listReminders:(RCTPromiseResolveBlock)resolve
                 remindersRejecter:(RCTPromiseRejectBlock)reject)
{
  EKEventStore *store = self.eventStore ?: (self.eventStore = [EKEventStore new]);
  [store requestAccessToEntityType:EKEntityTypeReminder completion:^(BOOL granted, NSError *error) {
    if (!granted) { reject(@"reminders_denied", error.localizedDescription ?: @"Reminders access was not granted.", error); return; }
    NSPredicate *predicate = [store predicateForIncompleteRemindersWithDueDateStarting:nil ending:nil calendars:nil];
    [store fetchRemindersMatchingPredicate:predicate completion:^(NSArray<EKReminder *> *reminders) {
      NSMutableArray *result = [NSMutableArray array];
      for (EKReminder *item in reminders ?: @[]) [result addObject:@{@"id": item.calendarItemIdentifier ?: @"", @"title": item.title ?: @"", @"notes": item.notes ?: @"", @"completed": @(item.completed)}];
      resolve(result);
    }];
  }];
}

RCT_REMAP_METHOD(createReminder,
                 createReminder:(NSDictionary *)fields
                 reminderResolver:(RCTPromiseResolveBlock)resolve
                 reminderRejecter:(RCTPromiseRejectBlock)reject)
{
  EKEventStore *store = self.eventStore ?: (self.eventStore = [EKEventStore new]);
  [store requestAccessToEntityType:EKEntityTypeReminder completion:^(BOOL granted, NSError *error) {
    if (!granted) { reject(@"reminders_denied", error.localizedDescription ?: @"Reminders access was not granted.", error); return; }
    EKReminder *item = [EKReminder reminderWithEventStore:store];
    item.title = [fields[@"title"] isKindOfClass:[NSString class]] ? fields[@"title"] : @"Reminder";
    item.notes = [fields[@"notes"] isKindOfClass:[NSString class]] ? fields[@"notes"] : nil;
    item.calendar = store.defaultCalendarForNewReminders;
    NSDate *due = PocketDateFromString(fields[@"due"]);
    if (due) item.dueDateComponents = [[NSCalendar currentCalendar] components:NSCalendarUnitYear | NSCalendarUnitMonth | NSCalendarUnitDay | NSCalendarUnitHour | NSCalendarUnitMinute fromDate:due];
    NSError *saveError = nil;
    if (![store saveReminder:item commit:YES error:&saveError]) { reject(@"reminders_write", saveError.localizedDescription ?: @"Could not create reminder.", saveError); return; }
    resolve(@{@"id": item.calendarItemIdentifier ?: @"", @"title": item.title ?: @"", @"due": due ? [[NSISO8601DateFormatter new] stringFromDate:due] : @""});
  }];
}

RCT_REMAP_METHOD(updateReminder,
                 updateReminder:(NSString *)identifier fields:(NSDictionary *)fields
                 updateReminderResolver:(RCTPromiseResolveBlock)resolve
                 updateReminderRejecter:(RCTPromiseRejectBlock)reject)
{
  EKEventStore *store = self.eventStore ?: (self.eventStore = [EKEventStore new]);
  [store requestAccessToEntityType:EKEntityTypeReminder completion:^(BOOL granted, NSError *error) {
    if (!granted) { reject(@"reminders_denied", error.localizedDescription ?: @"Reminders access was not granted.", error); return; }
    void (^update)(EKReminder *) = ^(EKReminder *reminder) {
      if ([fields[@"title"] isKindOfClass:[NSString class]]) reminder.title = fields[@"title"];
      if ([fields[@"notes"] isKindOfClass:[NSString class]]) reminder.notes = fields[@"notes"];
      if ([fields[@"completed"] respondsToSelector:@selector(boolValue)]) reminder.completed = [fields[@"completed"] boolValue];
      NSError *saveError = nil;
      if (![store saveReminder:reminder commit:YES error:&saveError]) { reject(@"reminders_write", saveError.localizedDescription ?: @"Could not update reminder.", saveError); return; }
      resolve(@{@"id": reminder.calendarItemIdentifier ?: @"", @"title": reminder.title ?: @"", @"completed": @(reminder.completed)});
    };
    EKCalendarItem *item = [store calendarItemWithIdentifier:identifier];
    if ([item isKindOfClass:[EKReminder class]]) { update((EKReminder *)item); return; }
    [store fetchRemindersMatchingPredicate:[store predicateForRemindersInCalendars:nil] completion:^(NSArray<EKReminder *> *items) {
      NSMutableArray<EKReminder *> *matches = [NSMutableArray array];
      for (EKReminder *candidate in items ?: @[]) if ([candidate.title caseInsensitiveCompare:identifier ?: @""] == NSOrderedSame) [matches addObject:candidate];
      if (matches.count != 1) { reject(matches.count ? @"reminder_ambiguous" : @"reminder_missing", matches.count ? @"More than one reminder has that title. Use a more specific title." : @"Reminder was not found.", nil); return; }
      update(matches.firstObject);
    }];
  }];
}

RCT_REMAP_METHOD(deleteReminder,
                 deleteReminder:(NSString *)identifier confirmed:(BOOL)confirmed
                 deleteReminderResolver:(RCTPromiseResolveBlock)resolve
                 deleteReminderRejecter:(RCTPromiseRejectBlock)reject)
{
  if (!confirmed) { reject(@"confirmation_required", @"Confirm reminder deletion in the app before continuing.", nil); return; }
  EKEventStore *store = self.eventStore ?: (self.eventStore = [EKEventStore new]);
  [store requestAccessToEntityType:EKEntityTypeReminder completion:^(BOOL granted, NSError *error) {
    if (!granted) { reject(@"reminders_denied", error.localizedDescription ?: @"Reminders access was not granted.", error); return; }
    EKCalendarItem *item = [store calendarItemWithIdentifier:identifier];
    void (^remove)(EKReminder *) = ^(EKReminder *reminder) {
      NSError *removeError = nil;
      if (![store removeReminder:reminder commit:YES error:&removeError]) { reject(@"reminders_delete", removeError.localizedDescription ?: @"Could not delete reminder.", removeError); return; }
      resolve(@YES);
    };
    if ([item isKindOfClass:[EKReminder class]]) { remove((EKReminder *)item); return; }
    [store fetchRemindersMatchingPredicate:[store predicateForRemindersInCalendars:nil] completion:^(NSArray<EKReminder *> *items) {
      NSMutableArray<EKReminder *> *matches = [NSMutableArray array];
      for (EKReminder *candidate in items ?: @[]) if ([candidate.title caseInsensitiveCompare:identifier ?: @""] == NSOrderedSame) [matches addObject:candidate];
      if (matches.count != 1) { reject(matches.count ? @"reminder_ambiguous" : @"reminder_missing", matches.count ? @"More than one reminder has that title. Use a more specific title." : @"Reminder was not found.", nil); return; }
      remove(matches.firstObject);
    }];
  }];
}

RCT_REMAP_METHOD(getStepCount,
                 getStepCountFrom:(NSString *)from to:(NSString *)to
                 stepsResolver:(RCTPromiseResolveBlock)resolve
                 stepsRejecter:(RCTPromiseRejectBlock)reject)
{
  if (![CMPedometer isStepCountingAvailable]) { reject(@"motion_unavailable", @"Step counting is not available on this iPhone.", nil); return; }
  NSDate *start = PocketDateFromString(from) ?: [NSDate dateWithTimeIntervalSinceNow:-86400];
  NSDate *end = PocketDateFromString(to) ?: [NSDate date];
  if ([end compare:start] != NSOrderedDescending) { reject(@"motion_range", @"Step count end date must be later than start date.", nil); return; }
  CMPedometer *pedometer = self.pedometer ?: (self.pedometer = [CMPedometer new]);
  [pedometer queryPedometerDataFromDate:start toDate:end withHandler:^(CMPedometerData *data, NSError *error) {
    if (error) { reject(@"motion_read", error.localizedDescription ?: @"Could not read step data.", error); return; }
    resolve(@{@"steps": data.numberOfSteps ?: @0, @"distanceMeters": data.distance ?: @0, @"floorsAscended": data.floorsAscended ?: @0, @"floorsDescended": data.floorsDescended ?: @0});
  }];
}

RCT_REMAP_METHOD(getCurrentLocation,
                 getCurrentLocation:(RCTPromiseResolveBlock)resolve
                 locationRejecter:(RCTPromiseRejectBlock)reject)
{
  self.locationResolve = resolve;
  self.locationReject = reject;
  if (!self.locationManager) {
    self.locationManager = [CLLocationManager new];
    self.locationManager.delegate = self;
    self.locationManager.desiredAccuracy = kCLLocationAccuracyHundredMeters;
  }
  CLAuthorizationStatus status = [CLLocationManager authorizationStatus];
  if (status == kCLAuthorizationStatusNotDetermined) {
    [self.locationManager requestWhenInUseAuthorization];
  } else if (status == kCLAuthorizationStatusAuthorizedWhenInUse || status == kCLAuthorizationStatusAuthorizedAlways) {
    [self.locationManager requestLocation];
  } else {
    self.locationReject(@"location_denied", @"Location permission was not granted.", nil);
    self.locationResolve = nil; self.locationReject = nil;
  }
}

- (void)locationManager:(CLLocationManager *)manager didChangeAuthorizationStatus:(CLAuthorizationStatus)status
{
  (void)manager;
  if (!self.locationResolve) return;
  if (status == kCLAuthorizationStatusAuthorizedWhenInUse || status == kCLAuthorizationStatusAuthorizedAlways) {
    [self.locationManager requestLocation];
  } else if (status == kCLAuthorizationStatusDenied || status == kCLAuthorizationStatusRestricted) {
    self.locationReject(@"location_denied", @"Location permission was not granted.", nil);
    self.locationResolve = nil; self.locationReject = nil;
  }
}

- (void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations
{
  (void)manager;
  CLLocation *location = locations.lastObject;
  if (!location || !self.locationResolve) return;
  RCTPromiseResolveBlock resolve = self.locationResolve;
  self.locationResolve = nil; self.locationReject = nil;
  resolve(@{@"latitude": @(location.coordinate.latitude), @"longitude": @(location.coordinate.longitude), @"accuracyMeters": @(location.horizontalAccuracy), @"timestamp": [[NSISO8601DateFormatter new] stringFromDate:location.timestamp]});
}

- (void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error
{
  (void)manager;
  if (!self.locationReject) return;
  RCTPromiseRejectBlock reject = self.locationReject;
  self.locationResolve = nil; self.locationReject = nil;
  reject(@"location_error", error.localizedDescription ?: @"Could not get your location.", error);
}

RCT_REMAP_METHOD(scheduleLocalNotification,
                 scheduleLocalNotification:(NSDictionary *)fields
                 notificationResolver:(RCTPromiseResolveBlock)resolve
                 notificationRejecter:(RCTPromiseRejectBlock)reject)
{
  NSDate *fireDate = PocketDateFromString(fields[@"fireDate"]);
  if (!fireDate || [fireDate timeIntervalSinceNow] <= 0) { reject(@"notification_date", @"Choose a future notification time.", nil); return; }
  UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
  [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge) completionHandler:^(BOOL granted, NSError *error) {
    if (!granted) { reject(@"notification_denied", error.localizedDescription ?: @"Notification permission was not granted.", error); return; }
    UNMutableNotificationContent *content = [UNMutableNotificationContent new];
    content.title = [fields[@"title"] isKindOfClass:[NSString class]] ? fields[@"title"] : @"Packet Agent";
    content.body = [fields[@"body"] isKindOfClass:[NSString class]] ? fields[@"body"] : @"You have a reminder.";
    NSMutableDictionary *userInfo = [NSMutableDictionary dictionary];
    NSString *kind = [fields[@"category"] isKindOfClass:[NSString class]] ? fields[@"category"] : @"";
    NSString *label = [fields[@"label"] isKindOfClass:[NSString class]] ? fields[@"label"] : @"";
    if (kind.length) userInfo[@"sparkEdgeKind"] = kind;
    if (label.length) userInfo[@"sparkEdgeLabel"] = label;
    userInfo[@"sparkEdgeFireDate"] = [fields[@"fireDate"] isKindOfClass:[NSString class]] ? fields[@"fireDate"] : @"";
    content.userInfo = userInfo;
    content.sound = [UNNotificationSound defaultSound];
    NSCalendar *calendar = [NSCalendar currentCalendar];
    NSDateComponents *components = [calendar components:(NSCalendarUnitYear | NSCalendarUnitMonth | NSCalendarUnitDay | NSCalendarUnitHour | NSCalendarUnitMinute | NSCalendarUnitSecond) fromDate:fireDate];
    UNCalendarNotificationTrigger *trigger = [UNCalendarNotificationTrigger triggerWithDateMatchingComponents:components repeats:NO];
    NSString *identifier = [[NSUUID UUID] UUIDString];
    UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:identifier content:content trigger:trigger];
    [center addNotificationRequest:request withCompletionHandler:^(NSError *addError) {
      if (addError) { reject(@"notification_schedule", addError.localizedDescription ?: @"Could not schedule notification.", addError); return; }
      resolve(@{@"identifier": identifier});
    }];
  }];
}

RCT_REMAP_METHOD(listLocalNotifications,
                 listLocalNotificationsWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  (void)reject;
  [[UNUserNotificationCenter currentNotificationCenter] getPendingNotificationRequestsWithCompletionHandler:^(NSArray<UNNotificationRequest *> *requests) {
    NSMutableArray *items = [NSMutableArray arrayWithCapacity:requests.count];
    for (UNNotificationRequest *request in requests) {
      NSDictionary *info = request.content.userInfo ?: @{};
      NSString *fireDate = [info[@"sparkEdgeFireDate"] isKindOfClass:[NSString class]] ? info[@"sparkEdgeFireDate"] : @"";
      NSString *label = [info[@"sparkEdgeLabel"] isKindOfClass:[NSString class]] ? info[@"sparkEdgeLabel"] : request.content.title;
      NSString *kind = [info[@"sparkEdgeKind"] isKindOfClass:[NSString class]] ? info[@"sparkEdgeKind"] : @"";
      [items addObject:@{ @"identifier": request.identifier ?: @"", @"title": request.content.title ?: @"", @"label": label ?: @"Timer", @"fireDate": fireDate, @"kind": kind }];
    }
    resolve(items);
  }];
}

RCT_REMAP_METHOD(cancelLocalNotification,
                 cancelLocalNotification:(NSString *)identifier
                 cancelNotificationResolver:(RCTPromiseResolveBlock)resolve
                 cancelNotificationRejecter:(RCTPromiseRejectBlock)reject)
{
  (void)reject;
  [[UNUserNotificationCenter currentNotificationCenter] removePendingNotificationRequestsWithIdentifiers:@[identifier ?: @""]];
  resolve(@YES);
}

RCT_REMAP_METHOD(authenticateWithTouchID,
                 authenticateWithTouchID:(NSString *)reason
                 authenticationResolver:(RCTPromiseResolveBlock)resolve
                 authenticationRejecter:(RCTPromiseRejectBlock)reject)
{
  LAContext *context = [LAContext new];
  NSError *error = nil;
  if (![context canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics error:&error]) {
    reject(@"biometry_unavailable", error.localizedDescription ?: @"Touch ID is not available.", error);
    return;
  }
  [context evaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics localizedReason:(reason.length ? reason : @"Confirm this action") reply:^(BOOL success, NSError *authError) {
    if (success) resolve(@YES);
    else reject(@"authentication_failed", authError.localizedDescription ?: @"Touch ID authentication failed.", authError);
  }];
}

RCT_REMAP_METHOD(authenticateDeviceOwner,
                 authenticateDeviceOwner:(NSString *)reason
                 ownerResolver:(RCTPromiseResolveBlock)resolve
                 ownerRejecter:(RCTPromiseRejectBlock)reject)
{
  LAContext *context = [LAContext new];
  [context evaluatePolicy:LAPolicyDeviceOwnerAuthentication localizedReason:reason reply:^(BOOL success, NSError *error) {
    if (success) resolve(@YES);
    else if ([error.domain isEqualToString:LAErrorDomain] &&
             (error.code == LAErrorUserCancel || error.code == LAErrorSystemCancel || error.code == LAErrorAppCancel)) resolve(@NO);
    else reject(@"device_authentication", error.localizedDescription ?: @"Device authentication failed.", nil);
  }];
}

RCT_REMAP_METHOD(postMCPRequest,
                 postMCPRequest:(NSString *)endpoint
                 mcpHeaders:(NSDictionary *)headers
                 mcpBody:(NSString *)body
                 mcpResolver:(RCTPromiseResolveBlock)resolve
                 mcpRejecter:(RCTPromiseRejectBlock)reject)
{
  NSURLComponents *parts = [NSURLComponents componentsWithString:endpoint];
  if (![parts.scheme.lowercaseString isEqualToString:@"https"] || !parts.host.length ||
      parts.user != nil || parts.password != nil || parts.fragment != nil || parts.query != nil || !parts.URL) {
    reject(@"mcp_endpoint", @"Enter a direct HTTPS MCP endpoint without credentials, query parameters, or a fragment.", nil);
    return;
  }
  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:parts.URL];
  request.HTTPMethod = @"POST";
  request.HTTPBody = [body dataUsingEncoding:NSUTF8StringEncoding];
  for (NSString *key in @[@"Accept", @"Content-Type", @"Authorization", @"Mcp-Session-Id", @"MCP-Protocol-Version"]) {
    if ([headers[key] isKindOfClass:NSString.class]) [request setValue:headers[key] forHTTPHeaderField:key];
  }
  NSURLSessionConfiguration *config = [NSURLSessionConfiguration ephemeralSessionConfiguration];
  config.HTTPCookieStorage = nil;
  config.URLCredentialStorage = nil;
  config.timeoutIntervalForRequest = 20;
  config.timeoutIntervalForResource = 25;
  PocketMCPRequest *delegate = [PocketMCPRequest new];
  delegate.data = [NSMutableData new];
  delegate.resolve = resolve;
  delegate.reject = reject;
  id message = [NSJSONSerialization JSONObjectWithData:request.HTTPBody options:0 error:nil];
  if ([message isKindOfClass:NSDictionary.class] && [message[@"id"] isKindOfClass:NSNumber.class]) delegate.requestID = message[@"id"];
  NSURLSession *session = [NSURLSession sessionWithConfiguration:config delegate:delegate delegateQueue:nil];
  [[session dataTaskWithRequest:request] resume];
}

RCT_REMAP_METHOD(shareText,
                 shareText:(NSString *)text
                 shareResolver:(RCTPromiseResolveBlock)resolve
                 shareRejecter:(RCTPromiseRejectBlock)reject)
{
  UIViewController *presenter = RCTPresentedViewController();
  if (!presenter) { reject(@"share_presenter", @"Could not open the share sheet.", nil); return; }
  UIActivityViewController *activity = [[UIActivityViewController alloc] initWithActivityItems:@[text ?: @""] applicationActivities:nil];
  [activity setCompletionWithItemsHandler:^(UIActivityType activityType, BOOL completed, NSArray *returnedItems, NSError *error) {
    (void)activityType; (void)returnedItems;
    if (error) reject(@"share_failed", error.localizedDescription ?: @"Sharing failed.", error);
    else resolve(@{@"completed": @(completed)});
  }];
  [presenter presentViewController:activity animated:YES completion:nil];
}

- (NSString *)mimeTypeForURL:(NSURL *)url
{
  NSString *extension = url.pathExtension.lowercaseString;
  NSDictionary *types = @{
    @"jpg": @"image/jpeg", @"jpeg": @"image/jpeg", @"png": @"image/png", @"gif": @"image/gif", @"heic": @"image/heic", @"webp": @"image/webp", @"svg": @"image/svg+xml",
    @"pdf": @"application/pdf", @"txt": @"text/plain", @"md": @"text/markdown", @"json": @"application/json", @"csv": @"text/csv",
    @"wav": @"audio/wav", @"mp3": @"audio/mpeg", @"m4a": @"audio/mp4", @"aac": @"audio/aac", @"mp4": @"video/mp4", @"mov": @"video/quicktime", @"m4v": @"video/x-m4v"
  };
  return types[extension] ?: @"application/octet-stream";
}

- (NSArray<NSDictionary *> *)copyPickedURLs:(NSArray<NSURL *> *)urls error:(NSError **)outError
{
  NSMutableArray *items = [NSMutableArray array];
  NSUInteger total = 0;
  for (NSURL *source in urls) {
    if (items.count >= 5) break;
    BOOL accessed = [source startAccessingSecurityScopedResource];
    NSNumber *size = nil;
    [source getResourceValue:&size forKey:NSURLFileSizeKey error:nil];
    NSUInteger bytes = size.unsignedIntegerValue;
    if (bytes == 0 || bytes > 8 * 1024 * 1024 || total + bytes > 16 * 1024 * 1024) {
      if (accessed) [source stopAccessingSecurityScopedResource];
      if (outError) *outError = [NSError errorWithDomain:@"PocketAudioAttachment" code:1 userInfo:@{NSLocalizedDescriptionKey:@"Each file must be under 8 MB, with 16 MB total per message."}];
      return nil;
    }
    NSString *extension = source.pathExtension.length ? source.pathExtension.lowercaseString : @"bin";
    NSString *filename = [NSString stringWithFormat:@"attachment-%@.%@", [[NSUUID UUID] UUIDString], extension];
    NSURL *destination = [PocketDataDirectory() URLByAppendingPathComponent:filename];
    NSError *copyError = nil;
    BOOL copied = [[NSFileManager defaultManager] copyItemAtURL:source toURL:destination error:&copyError];
    if (accessed) [source stopAccessingSecurityScopedResource];
    if (!copied) { if (outError) *outError = copyError; return nil; }
    total += bytes;
    [items addObject:@{@"uri":destination.absoluteString, @"mimeType":[self mimeTypeForURL:source], @"name":source.lastPathComponent ?: @"Attachment", @"size":@(bytes)}];
  }
  return items;
}

- (UIImage *)smallImage:(UIImage *)image
{
  CGFloat longest = MAX(image.size.width, image.size.height);
  CGFloat scale = longest > 1024.0 ? 1024.0 / longest : 1.0;
  CGSize size = CGSizeMake(MAX(1.0, floor(image.size.width * scale)), MAX(1.0, floor(image.size.height * scale)));
  UIGraphicsBeginImageContextWithOptions(size, YES, 1.0);
  [image drawInRect:CGRectMake(0, 0, size.width, size.height)];
  UIImage *small = UIGraphicsGetImageFromCurrentImageContext();
  UIGraphicsEndImageContext();
  return small ?: image;
}

- (void)imagePickerController:(UIImagePickerController *)picker didFinishPickingMediaWithInfo:(NSDictionary<NSString *,id> *)info
{
  if (self.cameraCaptureMode.length) {
    NSString *mode = self.cameraCaptureMode;
    NSError *error = nil;
    NSURL *savedURL = nil;
    NSString *mimeType = nil;
    NSString *displayName = nil;
    if ([mode isEqualToString:@"video"]) {
      NSURL *sourceURL = info[UIImagePickerControllerMediaURL];
      if (sourceURL.isFileURL) {
        NSString *extension = sourceURL.pathExtension.length ? sourceURL.pathExtension : @"mov";
        NSString *filename = [NSString stringWithFormat:@"camera-video-%@.%@", [[NSUUID UUID] UUIDString], extension];
        savedURL = [PocketDataDirectory() URLByAppendingPathComponent:filename];
        if (![[NSFileManager defaultManager] copyItemAtURL:sourceURL toURL:savedURL error:&error]) savedURL = nil;
        mimeType = [extension.lowercaseString isEqualToString:@"mp4"] ? @"video/mp4" : @"video/quicktime";
        displayName = @"Recorded video";
      }
    } else {
      UIImage *image = info[UIImagePickerControllerOriginalImage];
      NSData *jpeg = image ? UIImageJPEGRepresentation([self smallImage:image], 0.62) : nil;
      if (jpeg) {
        NSString *filename = [NSString stringWithFormat:@"camera-photo-%@.jpg", [[NSUUID UUID] UUIDString]];
        savedURL = [PocketDataDirectory() URLByAppendingPathComponent:filename];
        if (![jpeg writeToURL:savedURL options:NSDataWritingAtomic error:&error]) savedURL = nil;
        mimeType = @"image/jpeg";
        displayName = @"Camera photo";
      }
    }
    if (savedURL && self.pickerResolve) {
      self.pickerResolve(@{ @"cancelled": @NO, @"uri": savedURL.absoluteString, @"mimeType": mimeType ?: @"application/octet-stream", @"name": displayName ?: @"Camera capture", @"type": mode });
    } else if (self.pickerReject) {
      self.pickerReject(@"camera_capture", error.localizedDescription ?: @"iOS did not provide the captured media file.", error);
    }
    self.pickerResolve = nil;
    self.pickerReject = nil;
    self.imagePicker = nil;
    self.cameraCaptureMode = nil;
    [picker dismissViewControllerAnimated:YES completion:nil];
    return;
  }
  UIImage *image = info[UIImagePickerControllerEditedImage] ?: info[UIImagePickerControllerOriginalImage];
  NSError *error = nil;
  NSData *jpeg = image ? UIImageJPEGRepresentation([self smallImage:image], 0.62) : nil;
  if (!jpeg) {
    if (self.pickerReject) self.pickerReject(@"image", @"Could not load that image.", nil);
  } else {
    NSString *name = [NSString stringWithFormat:@"image-%@.jpg", [[NSUUID UUID] UUIDString]];
    NSURL *url = [PocketDataDirectory() URLByAppendingPathComponent:name];
    if (![jpeg writeToURL:url options:NSDataWritingAtomic error:&error]) {
      if (self.pickerReject) self.pickerReject(@"image_write", error.localizedDescription ?: @"Could not save the selected image.", error);
    } else if (self.pickerResolve) {
      self.pickerResolve(@{@"uri": url.absoluteString, @"mimeType": @"image/jpeg", @"name": @"Photo"});
    }
  }
  self.pickerResolve = nil; self.pickerReject = nil; self.imagePicker = nil;
  [picker dismissViewControllerAnimated:YES completion:nil];
}

- (void)imagePickerControllerDidCancel:(UIImagePickerController *)picker
{
  if (self.pickerResolve) self.pickerResolve(@{ @"cancelled": @YES });
  self.pickerResolve = nil; self.pickerReject = nil; self.imagePicker = nil;
  self.cameraCaptureMode = nil;
  [picker dismissViewControllerAnimated:YES completion:nil];
}

RCT_REMAP_METHOD(readImageBase64,
                 readImageBase64:(NSString *)uri
                 readImageResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  NSURL *url = [NSURL URLWithString:uri];
  if (!url.isFileURL) { reject(@"image_uri", @"Invalid local image path.", nil); return; }
  NSData *data = [NSData dataWithContentsOfURL:url options:NSDataReadingMappedIfSafe error:nil];
  if (!data) { reject(@"image_read", @"Could not read the saved image.", nil); return; }
  resolve([data base64EncodedStringWithOptions:0]);
}

RCT_REMAP_METHOD(saveMediaToPhotos,
                 saveMediaToPhotos:(NSString *)uri
                 mediaType:(NSString *)mediaType
                 saveMediaResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  NSURL *url = [NSURL URLWithString:uri];
  if (!url.isFileURL || ![[NSFileManager defaultManager] fileExistsAtPath:url.path]) {
    reject(@"photos_source", @"The captured media file is no longer available.", nil); return;
  }
  PHAuthorizationStatus status;
  if (@available(iOS 14.0, *)) status = [PHPhotoLibrary authorizationStatusForAccessLevel:PHAccessLevelAddOnly];
  else status = [PHPhotoLibrary authorizationStatus];
  void (^save)(void) = ^{
    [[PHPhotoLibrary sharedPhotoLibrary] performChanges:^{
      if ([mediaType.lowercaseString isEqualToString:@"video"]) {
        [PHAssetChangeRequest creationRequestForAssetFromVideoAtFileURL:url];
      } else {
        [PHAssetChangeRequest creationRequestForAssetFromImageAtFileURL:url];
      }
    } completionHandler:^(BOOL success, NSError *error) {
      dispatch_async(dispatch_get_main_queue(), ^{
        if (!success) reject(@"photos_save", error.localizedDescription ?: @"iOS could not save this capture to Photos.", error);
        else {
          [[NSFileManager defaultManager] removeItemAtURL:url error:nil];
          resolve(@YES);
        }
      });
    }];
  };
  if (status == PHAuthorizationStatusAuthorized || status == PHAuthorizationStatusLimited) { save(); return; }
  if (status == PHAuthorizationStatusDenied || status == PHAuthorizationStatusRestricted) {
    reject(@"photos_permission", @"Photo Library access is disabled. Allow Packet Agent to add items in iPhone Settings.", nil); return;
  }
  void (^authorizationResult)(PHAuthorizationStatus) = ^(PHAuthorizationStatus newStatus) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (newStatus == PHAuthorizationStatusAuthorized || newStatus == PHAuthorizationStatusLimited) save();
      else reject(@"photos_permission", @"Photo Library permission was not granted.", nil);
    });
  };
  if (@available(iOS 14.0, *)) [PHPhotoLibrary requestAuthorizationForAccessLevel:PHAccessLevelAddOnly handler:authorizationResult];
  else [PHPhotoLibrary requestAuthorization:authorizationResult];
}

RCT_REMAP_METHOD(readVideoFramesBase64,
                 readVideoFramesBase64:(NSString *)uri
                 videoFramesResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  NSURL *url = [NSURL URLWithString:uri];
  if (!url.isFileURL || ![[NSFileManager defaultManager] fileExistsAtPath:url.path]) {
    reject(@"video_uri", @"The captured video file is no longer available.", nil); return;
  }
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    AVURLAsset *asset = [AVURLAsset URLAssetWithURL:url options:nil];
    double duration = CMTimeGetSeconds(asset.duration);
    if (!isfinite(duration) || duration <= 0.0) {
      dispatch_async(dispatch_get_main_queue(), ^{ reject(@"video_duration", @"Could not read the captured video's duration.", nil); });
      return;
    }
    AVAssetImageGenerator *generator = [AVAssetImageGenerator assetImageGeneratorWithAsset:asset];
    generator.appliesPreferredTrackTransform = YES;
    generator.maximumSize = CGSizeMake(512.0, 512.0);
    NSMutableArray<NSString *> *frames = [NSMutableArray arrayWithCapacity:20];
    NSUInteger frameCount = MIN(20, MAX(1, (NSUInteger)ceil(duration)));
    NSError *frameError = nil;
    for (NSUInteger index = 0; index < frameCount; index++) {
      CMTime time = CMTimeMake((int64_t)index, 1);
      if (CMTimeGetSeconds(time) >= duration) break;
      CGImageRef imageRef = [generator copyCGImageAtTime:time actualTime:NULL error:&frameError];
      if (!imageRef) continue;
      UIImage *image = [UIImage imageWithCGImage:imageRef];
      CGImageRelease(imageRef);
      NSData *jpeg = UIImageJPEGRepresentation(image, 0.38);
      if (jpeg.length) [frames addObject:[jpeg base64EncodedStringWithOptions:0]];
    }
    dispatch_async(dispatch_get_main_queue(), ^{
      if (!frames.count) reject(@"video_frames", frameError.localizedDescription ?: @"Could not extract a frame from the captured video.", frameError);
      else resolve(frames);
    });
  });
}

RCT_REMAP_METHOD(startAudioRecording,
                 startAudioRecordingWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  if (self.capturing || self.dictating) { reject(@"audio_busy", @"The microphone is already being used by Live voice or dictation. End that session first.", nil); return; }
  if (self.audioRecorder.isRecording) { resolve(@YES); return; }
  void (^start)(void) = ^{
    AVAudioSession *session = [AVAudioSession sharedInstance];
    NSError *error = nil;
    if (![session setCategory:AVAudioSessionCategoryPlayAndRecord mode:AVAudioSessionModeDefault options:AVAudioSessionCategoryOptionDefaultToSpeaker error:&error] || ![session setActive:YES error:&error]) {
      reject(@"audio_session", error.localizedDescription ?: @"Could not activate microphone recording.", error); return;
    }
    NSURL *url = [PocketDataDirectory() URLByAppendingPathComponent:[NSString stringWithFormat:@"voice-recording-%@.m4a", [[NSUUID UUID] UUIDString]]];
    NSDictionary *settings = @{
      AVFormatIDKey: @(kAudioFormatMPEG4AAC),
      AVSampleRateKey: @16000,
      AVNumberOfChannelsKey: @1,
      AVEncoderBitRateKey: @48000,
      AVEncoderAudioQualityKey: @(AVAudioQualityLow),
    };
    AVAudioRecorder *recorder = [[AVAudioRecorder alloc] initWithURL:url settings:settings error:&error];
    if (!recorder || ![recorder prepareToRecord] || ![recorder recordForDuration:300.0]) {
      [session setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil];
      reject(@"audio_recorder", error.localizedDescription ?: @"Could not start audio recording.", error); return;
    }
    recorder.delegate = self;
    self.audioRecorder = recorder;
    self.audioRecordingURL = url;
    self.audioRecordingStopRequested = NO;
    resolve(@YES);
  };
  AVAudioSession *session = [AVAudioSession sharedInstance];
  if ([session recordPermission] == AVAudioSessionRecordPermissionGranted) start();
  else if ([session recordPermission] == AVAudioSessionRecordPermissionDenied) reject(@"microphone_permission", @"Microphone access is disabled for Packet Agent in iPhone Settings.", nil);
  else [session requestRecordPermission:^(BOOL granted) {
    dispatch_async(dispatch_get_main_queue(), ^{ if (granted) start(); else reject(@"microphone_permission", @"Microphone permission was not granted.", nil); });
  }];
}

RCT_REMAP_METHOD(stopAudioRecording,
                 stopAudioRecordingWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  AVAudioRecorder *recorder = self.audioRecorder;
  NSURL *url = self.audioRecordingURL;
  if (!recorder || !url) { resolve(@{ @"recording": @NO }); return; }
  self.audioRecordingStopRequested = YES;
  [recorder stop];
  self.audioRecorder = nil;
  self.audioRecordingURL = nil;
  [[AVAudioSession sharedInstance] setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil];
  if (![[NSFileManager defaultManager] fileExistsAtPath:url.path]) { reject(@"audio_file", @"The recording file was not created.", nil); return; }
  resolve(@{ @"recording": @YES, @"uri": url.absoluteString, @"mimeType": @"audio/mp4", @"name": @"Voice recording.m4a", @"type": @"audio" });
}

- (void)audioRecorderDidFinishRecording:(AVAudioRecorder *)recorder successfully:(BOOL)flag
{
  if (self.audioRecordingStopRequested) { self.audioRecordingStopRequested = NO; return; }
  NSURL *url = self.audioRecordingURL;
  self.audioRecorder = nil;
  self.audioRecordingURL = nil;
  [[AVAudioSession sharedInstance] setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil];
  if (!flag || !url) return;
  [self sendEventWithName:@"PocketAudioRecordingFinished" body:@{ @"uri": url.absoluteString, @"mimeType": @"audio/mp4", @"name": @"Voice recording.m4a", @"type": @"audio" }];
}

RCT_REMAP_METHOD(readAttachmentBase64,
                 readAttachmentBase64:(NSString *)uri
                 readAttachmentResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  NSURL *url = [NSURL URLWithString:uri];
  if (!url.isFileURL) { reject(@"attachment_uri", @"Invalid local attachment path.", nil); return; }
  NSNumber *size = nil;
  [url getResourceValue:&size forKey:NSURLFileSizeKey error:nil];
  if (size.unsignedIntegerValue > 8 * 1024 * 1024) { reject(@"attachment_size", @"Attachment exceeds the 8 MB limit.", nil); return; }
  NSData *data = [NSData dataWithContentsOfURL:url options:NSDataReadingMappedIfSafe error:nil];
  if (!data) { reject(@"attachment_read", @"Could not read the saved attachment.", nil); return; }
  resolve([data base64EncodedStringWithOptions:0]);
}

RCT_REMAP_METHOD(readAttachmentText,
                 readAttachmentText:(NSString *)uri
                 readAttachmentTextResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  NSURL *url = [NSURL URLWithString:uri];
  if (!url.isFileURL) { reject(@"attachment_uri", @"Invalid local attachment path.", nil); return; }
  NSNumber *size = nil;
  [url getResourceValue:&size forKey:NSURLFileSizeKey error:nil];
  if (size.unsignedIntegerValue > 1024 * 1024) { reject(@"attachment_size", @"SVG source exceeds 1 MB.", nil); return; }
  NSData *data = [NSData dataWithContentsOfURL:url options:NSDataReadingMappedIfSafe error:nil];
  NSString *text = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
  if (!text) { reject(@"attachment_read", @"Could not read the SVG source.", nil); return; }
  resolve(text);
}

RCT_REMAP_METHOD(saveAttachmentBase64,
                 saveAttachmentBase64:(NSString *)base64
                 mimeType:(NSString *)mimeType
                 originalName:(NSString *)originalName
                 saveAttachmentResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  NSData *data = [[NSData alloc] initWithBase64EncodedString:base64 options:0];
  if (!data || !data.length || data.length > 8 * 1024 * 1024) { reject(@"attachment_data", @"Invalid or oversized attachment in backup.", nil); return; }
  NSString *extension = [originalName.pathExtension.lowercaseString copy];
  if (extension.length > 10 || [extension rangeOfCharacterFromSet:[[NSCharacterSet alphanumericCharacterSet] invertedSet]].location != NSNotFound) extension = @"bin";
  NSString *name = [NSString stringWithFormat:@"restored-%@.%@", [[NSUUID UUID] UUIDString], extension.length ? extension : @"bin"];
  NSURL *url = [PocketDataDirectory() URLByAppendingPathComponent:name];
  NSError *error = nil;
  if (![data writeToURL:url options:NSDataWritingAtomic error:&error]) { reject(@"attachment_restore", error.localizedDescription ?: @"Could not restore the attachment.", error); return; }
  resolve(@{@"uri":url.absoluteString, @"mimeType":mimeType ?: @"application/octet-stream", @"name":originalName ?: @"Attachment", @"size":@(data.length)});
}

RCT_REMAP_METHOD(saveImageBase64,
                 saveImageBase64:(NSString *)base64
                 mimeType:(NSString *)mimeType
                 saveImageResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  NSData *data = [[NSData alloc] initWithBase64EncodedString:base64 options:0];
  if (!data || !data.length || data.length > 8 * 1024 * 1024) { reject(@"image_data", @"Invalid or oversized backup image.", nil); return; }
  NSString *name = [NSString stringWithFormat:@"restored-%@.jpg", [[NSUUID UUID] UUIDString]];
  NSURL *url = [PocketDataDirectory() URLByAppendingPathComponent:name];
  NSError *error = nil;
  if (![data writeToURL:url options:NSDataWritingAtomic error:&error]) { reject(@"image_restore", error.localizedDescription ?: @"Could not restore the image.", error); return; }
  resolve(url.absoluteString);
  (void)mimeType;
}

RCT_REMAP_METHOD(shareAgentProfile,
                 shareAgentProfile:(NSString *)json
                 profileResolver:(RCTPromiseResolveBlock)resolve
                 profileRejecter:(RCTPromiseRejectBlock)reject)
{
  if (json.length == 0 || json.length > 300000) {
    reject(@"agent_profile_size", @"The agent profile is empty or too large.", nil);
    return;
  }
  UIViewController *presenter = RCTPresentedViewController();
  if (!presenter) {
    reject(@"agent_profile_presenter", @"Could not open the share sheet.", nil);
    return;
  }
  NSString *filename = [NSString stringWithFormat:@"Packet Agent Profile-%@.json", NSUUID.UUID.UUIDString];
  NSURL *url = [NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:filename]];
  NSError *error = nil;
  NSData *data = [json dataUsingEncoding:NSUTF8StringEncoding];
  if (![data writeToURL:url options:NSDataWritingAtomic | NSDataWritingFileProtectionComplete error:&error]) {
    reject(@"agent_profile_write", @"Could not prepare the agent profile.", error);
    return;
  }
  UIActivityViewController *share = [[UIActivityViewController alloc] initWithActivityItems:@[url] applicationActivities:nil];
  share.popoverPresentationController.sourceView = presenter.view;
  share.popoverPresentationController.sourceRect = CGRectMake(CGRectGetMidX(presenter.view.bounds), CGRectGetMidY(presenter.view.bounds), 1, 1);
  share.completionWithItemsHandler = ^(UIActivityType activityType, BOOL completed, NSArray *returnedItems, NSError *shareError) {
    [[NSFileManager defaultManager] removeItemAtURL:url error:NULL];
    if (shareError) reject(@"agent_profile_share", @"Could not share the agent profile.", shareError);
    else resolve(@(completed));
  };
  [presenter presentViewController:share animated:YES completion:nil];
}

RCT_REMAP_METHOD(exportBackup,
                 exportBackup:(NSString *)json
                 exportBackupResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  if (![json isKindOfClass:[NSString class]] || json.length > 24 * 1024 * 1024) { reject(@"backup_size", @"Backup is invalid or too large.", nil); return; }
  NSURL *url = [NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:[NSString stringWithFormat:@"Packet Agent-Backup-%@.json", [[NSUUID UUID] UUIDString]]]];
  NSError *error = nil;
  if (![json writeToURL:url atomically:YES encoding:NSUTF8StringEncoding error:&error]) { reject(@"backup_write", error.localizedDescription ?: @"Could not prepare the backup.", error); return; }
  UIViewController *presenter = RCTPresentedViewController();
  if (!presenter) { reject(@"presenter", @"Could not open the Files picker right now.", nil); return; }
  self.exportingBackup = YES;
  self.pickerResolve = resolve;
  self.pickerReject = reject;
  self.documentPicker = [[UIDocumentPickerViewController alloc] initWithURL:url inMode:UIDocumentPickerModeExportToService];
  self.documentPicker.delegate = self;
  self.documentPicker.modalPresentationStyle = UIModalPresentationFormSheet;
  [presenter presentViewController:self.documentPicker animated:YES completion:nil];
}

RCT_REMAP_METHOD(importBackup,
                 importBackupWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  UIViewController *presenter = RCTPresentedViewController();
  if (!presenter) { reject(@"presenter", @"Could not open the Files picker right now.", nil); return; }
  self.exportingBackup = NO;
  self.pickerResolve = resolve;
  self.pickerReject = reject;
  self.documentPicker = [[UIDocumentPickerViewController alloc] initWithDocumentTypes:@[@"public.json", @"public.text", @"public.data"] inMode:UIDocumentPickerModeImport];
  self.documentPicker.delegate = self;
  self.documentPicker.modalPresentationStyle = UIModalPresentationFormSheet;
  [presenter presentViewController:self.documentPicker animated:YES completion:nil];
}

- (void)documentPicker:(UIDocumentPickerViewController *)controller didPickDocumentAtURL:(NSURL *)url
{
  if (self.exportingBackup) {
    if (self.pickerResolve) self.pickerResolve(@{@"cancelled": @NO, @"uri": url.absoluteString});
  } else if (self.pickingAttachments) {
    NSError *error = nil;
    NSArray *items = [self copyPickedURLs:@[url] error:&error];
    if (items && self.pickerResolve) self.pickerResolve(@{@"cancelled":@NO, @"attachments":items});
    else if (self.pickerReject) self.pickerReject(@"attachment_import", error.localizedDescription ?: @"Could not copy the selected file.", error);
  } else {
    BOOL accessed = [url startAccessingSecurityScopedResource];
    NSError *error = nil;
    NSData *data = [NSData dataWithContentsOfURL:url options:NSDataReadingMappedIfSafe error:&error];
    if (accessed) [url stopAccessingSecurityScopedResource];
    if (!data || data.length > 24 * 1024 * 1024) {
      if (self.pickerReject) self.pickerReject(@"backup_read", error.localizedDescription ?: @"The selected backup is missing or too large.", error);
    } else {
      NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
      if (self.pickerResolve) self.pickerResolve(@{@"cancelled": @NO, @"json": json ?: @""});
    }
  }
  self.pickerResolve = nil; self.pickerReject = nil; self.documentPicker = nil;
  self.pickingAttachments = NO;
  (void)controller;
}

- (void)documentPicker:(UIDocumentPickerViewController *)controller didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls
{
  if (self.pickingAttachments) {
    NSError *error = nil;
    NSArray *items = [self copyPickedURLs:urls error:&error];
    if (items && self.pickerResolve) self.pickerResolve(@{@"cancelled":@NO, @"attachments":items});
    else if (self.pickerReject) self.pickerReject(@"attachment_import", error.localizedDescription ?: @"Could not copy the selected files.", error);
    self.pickerResolve = nil; self.pickerReject = nil; self.documentPicker = nil; self.pickingAttachments = NO;
  } else if (urls.count) {
    [self documentPicker:controller didPickDocumentAtURL:urls.firstObject];
  }
}

- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller
{
  if (self.pickerResolve) self.pickerResolve(@{@"cancelled": @YES});
  self.pickerResolve = nil; self.pickerReject = nil; self.documentPicker = nil;
  self.pickingAttachments = NO;
  (void)controller;
}

RCT_REMAP_METHOD(copyText,
                 copyText:(NSString *)text
                 copyResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  UIPasteboard.generalPasteboard.string = text ?: @"";
  resolve(@YES); (void)reject;
}

RCT_REMAP_METHOD(speakText,
                 speakText:(NSString *)text
                 speakResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  [self.speechSynthesizer stopSpeakingAtBoundary:AVSpeechBoundaryImmediate];
  self.speechSynthesizer = [AVSpeechSynthesizer new];
  self.speechSynthesizer.delegate = self;
  AVSpeechUtterance *utterance = [[AVSpeechUtterance alloc] initWithString:text ?: @""];
  utterance.rate = AVSpeechUtteranceDefaultSpeechRate;
  [self.speechSynthesizer speakUtterance:utterance];
  resolve(@YES); (void)reject;
}

RCT_EXPORT_METHOD(stopSpeaking)
{
  [self.speechSynthesizer stopSpeakingAtBoundary:AVSpeechBoundaryImmediate];
}

RCT_REMAP_METHOD(startDictation,
                 startDictationWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  if (self.dictating) { resolve(@YES); return; }
  [SFSpeechRecognizer requestAuthorization:^(SFSpeechRecognizerAuthorizationStatus status) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (status != SFSpeechRecognizerAuthorizationStatusAuthorized) {
        reject(@"speech_permission", @"Allow Speech Recognition in Settings to use voice typing.", nil);
        return;
      }
      [self beginDictationWithResolver:resolve rejecter:reject];
    });
  }];
}

- (void)beginDictationWithResolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject
{
  self.speechRecognizer = [[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:@"en-US"]];
  if (!self.speechRecognizer.isAvailable) {
    self.speechRecognizer = [[SFSpeechRecognizer alloc] initWithLocale:[NSLocale currentLocale]];
  }
  if (!self.speechRecognizer.isAvailable) {
    reject(@"speech_unavailable", @"Speech recognition is unavailable right now. Check the connection and try again.", nil);
    return;
  }
  NSError *error = nil;
  AVAudioSession *session = [AVAudioSession sharedInstance];
  if (![session setCategory:AVAudioSessionCategoryRecord mode:AVAudioSessionModeMeasurement options:AVAudioSessionCategoryOptionDuckOthers error:&error] ||
      ![session setActive:YES error:&error]) {
    reject(@"speech_audio_session", error.localizedDescription ?: @"Could not start microphone capture.", error);
    return;
  }
  self.dictationEngine = [AVAudioEngine new];
  self.speechRequest = [SFSpeechAudioBufferRecognitionRequest new];
  self.speechRequest.shouldReportPartialResults = YES;
  self.speechTask = [self.speechRecognizer recognitionTaskWithRequest:self.speechRequest resultHandler:^(SFSpeechRecognitionResult *result, NSError *taskError) {
    if (result) {
      NSString *transcript = result.bestTranscription.formattedString ?: @"";
      dispatch_async(dispatch_get_main_queue(), ^{
        [self sendEventWithName:@"PocketDictation" body:@{ @"text": transcript, @"isFinal": @(result.isFinal) }];
      });
    }
    if (taskError) {
      dispatch_async(dispatch_get_main_queue(), ^{
        if (self.dictating) [self sendEventWithName:@"PocketDictation" body:@{ @"error": taskError.localizedDescription ?: @"Speech recognition stopped." }];
        [self stopDictationResources];
      });
    } else if (result.isFinal) {
      dispatch_async(dispatch_get_main_queue(), ^{ [self stopDictationResources]; });
    }
  }];
  AVAudioInputNode *input = self.dictationEngine.inputNode;
  AVAudioFormat *format = [input inputFormatForBus:0];
  [self sendEventWithName:@"PocketDictation" body:@{
    @"diagnostic": @"input-ready",
    @"inputAvailable": @(session.isInputAvailable),
    @"inputChannels": @(session.inputNumberOfChannels),
    @"sampleRate": @(format.sampleRate),
    @"channels": @(format.channelCount),
    @"format": PocketAudioFormatName(format.commonFormat)
  }];
  __weak typeof(self) weakSelf = self;
  [input installTapOnBus:0 bufferSize:1024 format:format block:^(AVAudioPCMBuffer *buffer, AVAudioTime *when) {
    [weakSelf.speechRequest appendAudioPCMBuffer:buffer];
    NSUInteger meterSamples = 0;
    NSUInteger meterBytes = 0;
    double rawRMS = 0.0;
    double level = PocketAudioRMSLevel(buffer, &meterSamples, &meterBytes, &rawRMS);
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    if (now - weakSelf.lastDictationMeterAt >= 0.2) {
      weakSelf.lastDictationMeterAt = now;
      dispatch_async(dispatch_get_main_queue(), ^{
        if (weakSelf.dictating) [weakSelf sendEventWithName:@"PocketDictation" body:@{
          @"level": @(level),
          @"diagnostic": @"buffer",
          @"frames": @(buffer.frameLength),
          @"samples": @(meterSamples),
          @"bytes": @(meterBytes),
          @"rms": @(rawRMS),
          @"format": PocketAudioFormatName(buffer.format.commonFormat)
        }];
      });
    }
    (void)when;
  }];
  self.dictating = YES;
  NSError *engineError = nil;
  if (![self.dictationEngine startAndReturnError:&engineError]) {
    [input removeTapOnBus:0];
    [self stopDictationResources];
    reject(@"speech_start", engineError.localizedDescription ?: @"Could not start speech recognition.", engineError);
    return;
  }
  resolve(@YES);
}

RCT_EXPORT_METHOD(stopDictation)
{
  [self stopDictationResources];
}

- (void)stopDictationResources
{
  if (self.dictationEngine) {
    [self.dictationEngine.inputNode removeTapOnBus:0];
    [self.dictationEngine stop];
    self.dictationEngine = nil;
  }
  [self.speechRequest endAudio];
  self.speechRequest = nil;
  [self.speechTask cancel];
  self.speechTask = nil;
  self.speechRecognizer = nil;
  self.dictating = NO;
  self.lastDictationMeterAt = 0;
  [[AVAudioSession sharedInstance] setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil];
}

- (void)speechSynthesizer:(AVSpeechSynthesizer *)synthesizer didFinishSpeechUtterance:(AVSpeechUtterance *)utterance
{
  [self sendEventWithName:@"PocketSpeechFinished" body:@{}];
  (void)synthesizer; (void)utterance;
}

RCT_REMAP_METHOD(start,
                 startWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  if (self.capturing) { resolve(@YES); return; }
  AVAudioSession *session = [AVAudioSession sharedInstance];
  if (session.recordPermission == AVAudioSessionRecordPermissionDenied) {
    reject(@"audio_permission", @"Packet Agent does not have microphone access. Enable Microphone for Packet Agent in iPhone Settings, then try Live again.", nil);
    return;
  }
  if (session.recordPermission == AVAudioSessionRecordPermissionUndetermined) {
    [session requestRecordPermission:^(BOOL granted) {
      dispatch_async(dispatch_get_main_queue(), ^{
        if (!granted) {
          reject(@"audio_permission", @"Allow microphone access for Packet Agent to use Live voice.", nil);
          return;
        }
        [self startWithResolver:resolve rejecter:reject];
      });
    }];
    return;
  }
  NSError *error = nil;
  if (![session setCategory:AVAudioSessionCategoryPlayAndRecord
                withOptions:AVAudioSessionCategoryOptionDefaultToSpeaker | AVAudioSessionCategoryOptionAllowBluetooth
                      error:&error] ||
      ![session setMode:AVAudioSessionModeVoiceChat error:&error] ||
      ![session setActive:YES error:&error]) {
    reject(@"audio_session", error.localizedDescription ?: @"Could not activate iPhone audio.", error);
    return;
  }

  self.engine = [AVAudioEngine new];
  self.player = [AVAudioPlayerNode new];
  self.player.volume = 1.0f;
  self.player.pan = 0.0f;
  self.playbackGain = PocketLiveOutputGain;
  if (self.liveOutputMultiplier <= 0.0f) self.liveOutputMultiplier = 1.0f;
  [self.engine attachNode:self.player];
  // AVAudioEngine's mixer connection must use a mixer-compatible PCM format.
  // Gemini sends signed 16-bit PCM, but connecting that format directly to the
  // main mixer throws an uncaught CoreAudio exception on iOS 12 (error -10868).
  // Keep the player graph in non-interleaved Float32 and convert each Gemini
  // chunk in playPCM: before scheduling it.
  AVAudioFormat *playFormat = [[AVAudioFormat alloc] initWithCommonFormat:AVAudioPCMFormatFloat32
                                                               sampleRate:24000
                                                                 channels:1
                                                              interleaved:NO];
  if (!playFormat) {
    self.engine = nil;
    self.player = nil;
    [session setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil];
    reject(@"audio_format", @"Could not prepare Gemini Live playback audio.", nil);
    return;
  }
  @try {
    [self.engine connect:self.player to:self.engine.mainMixerNode format:playFormat];
  } @catch (NSException *exception) {
    self.engine = nil;
    self.player = nil;
    [session setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil];
    NSError *connectionError = [NSError errorWithDomain:@"PocketAudioGraph"
                                                    code:-10868
                                                userInfo:@{NSLocalizedDescriptionKey: exception.reason ?: @"The iPhone could not connect its audio playback graph."}];
    reject(@"audio_graph", connectionError.localizedDescription, connectionError);
    return;
  }
  AVAudioInputNode *input = self.engine.inputNode;
  self.captureFormat = [input inputFormatForBus:0];
  AVAudioFormat *wireFormat = [[AVAudioFormat alloc] initWithCommonFormat:AVAudioPCMFormatInt16
                                                                sampleRate:16000
                                                                  channels:1
                                                               interleaved:NO];
  self.converter = [[AVAudioConverter alloc] initFromFormat:self.captureFormat toFormat:wireFormat];
  if (!self.converter) {
    reject(@"audio_format", @"Could not prepare 16 kHz microphone audio.", nil);
    return;
  }
  self.pendingPCM = [NSMutableData data];
  self.tapBufferCount = 0;
  self.convertedBufferCount = 0;
  self.convertedFrameCount = 0;
  self.emittedFrameCount = 0;
  self.conversionErrorCount = 0;
  self.emptyConversionCount = 0;
  self.pendingPlaybackBuffers = 0;
  self.echoSuppressedFrames = 0;
  self.lastEchoReportAt = 0;
  self.lastInputLevel = 0;
  __weak typeof(self) weakSelf = self;
  [input installTapOnBus:0 bufferSize:1024 format:self.captureFormat block:^(AVAudioPCMBuffer *buffer, AVAudioTime *when) {
    [weakSelf processBuffer:buffer];
  }];
  NSError *engineError = nil;
  if (![self.engine startAndReturnError:&engineError]) {
    [input removeTapOnBus:0];
    reject(@"audio_start", engineError.localizedDescription ?: @"Could not start the microphone.", engineError);
    return;
  }
  [self.player play];
  self.capturing = YES;
  resolve(@YES);
}

RCT_REMAP_METHOD(setLiveSpeaker,
                 setLiveSpeaker:(BOOL)speaker
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  AVAudioSession *session = [AVAudioSession sharedInstance];
  AVAudioSessionCategoryOptions options = AVAudioSessionCategoryOptionAllowBluetooth;
  if (speaker) options |= AVAudioSessionCategoryOptionDefaultToSpeaker;
  NSError *error = nil;
  if (![session setCategory:AVAudioSessionCategoryPlayAndRecord withOptions:options error:&error] ||
      ![session setMode:AVAudioSessionModeVoiceChat error:&error] ||
      ![session overrideOutputAudioPort:speaker ? AVAudioSessionPortOverrideSpeaker : AVAudioSessionPortOverrideNone error:&error] ||
      ![session setActive:YES error:&error]) {
    reject(@"audio_route", error.localizedDescription ?: @"Could not change the Live audio output route.", error);
    return;
  }
  resolve(@YES);
}

- (void)processBuffer:(AVAudioPCMBuffer *)inputBuffer
{
  self.tapBufferCount++;
  self.lastInputLevel = MIN(1.0, PocketAudioRMSLevel(inputBuffer, NULL, NULL, NULL) * PocketLiveInputGain);
  if (!self.capturing && !self.engine.isRunning) return;
  // Speaker playback can leak back into the built-in microphone even in
  // VoiceChat mode. Do not send queued assistant audio back as fresh user
  // speech; keep a low-rate meter event so the voice UI remains responsive.
  if (self.pendingPlaybackBuffers > 0) {
    self.echoSuppressedFrames++;
    self.pendingPCM.length = 0;
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    if (now - self.lastEchoReportAt >= 0.08) {
      self.lastEchoReportAt = now;
      double level = self.lastInputLevel;
      dispatch_async(dispatch_get_main_queue(), ^{
        if (self.capturing) [self sendEventWithName:@"PocketAudioFrame" body:@{@"level": @(level), @"mutedByPlayback": @YES}];
      });
    }
    return;
  }
  AVAudioFrameCount outputCapacity = (AVAudioFrameCount)ceil(inputBuffer.frameLength * 16000.0 / self.captureFormat.sampleRate) + 32;
  AVAudioFormat *format = self.converter.outputFormat;
  AVAudioPCMBuffer *converted = [[AVAudioPCMBuffer alloc] initWithPCMFormat:format frameCapacity:outputCapacity];
  __block BOOL consumed = NO;
  NSError *error = nil;
  [self.converter convertToBuffer:converted error:&error withInputFromBlock:^AVAudioBuffer *(AVAudioPacketCount packets, AVAudioConverterInputStatus *status) {
    if (consumed) { *status = AVAudioConverterInputStatus_NoDataNow; return nil; }
    consumed = YES; *status = AVAudioConverterInputStatus_HaveData; return inputBuffer;
  }];
  if (error) { self.conversionErrorCount++; return; }
  self.convertedBufferCount++;
  if (converted.frameLength == 0 || !converted.int16ChannelData) {
    self.emptyConversionCount++;
    return;
  }
  self.convertedFrameCount += converted.frameLength;
  int16_t *convertedSamples = converted.int16ChannelData[0];
  for (AVAudioFrameCount i = 0; i < converted.frameLength; i++) {
    int32_t amplified = (int32_t)convertedSamples[i] * (int32_t)PocketLiveInputGain;
    if (amplified > INT16_MAX) amplified = INT16_MAX;
    if (amplified < INT16_MIN) amplified = INT16_MIN;
    convertedSamples[i] = (int16_t)amplified;
  }
  [self.pendingPCM appendBytes:convertedSamples length:converted.frameLength * sizeof(int16_t)];
  const NSUInteger frameBytes = 16000 * 2 * 40 / 1000;
  while (self.pendingPCM.length >= frameBytes) {
    NSData *frame = [self.pendingPCM subdataWithRange:NSMakeRange(0, frameBytes)];
    [self.pendingPCM replaceBytesInRange:NSMakeRange(0, frameBytes) withBytes:NULL length:0];
    NSString *base64 = [frame base64EncodedStringWithOptions:0];
    double level = self.lastInputLevel;
    dispatch_async(dispatch_get_main_queue(), ^{
      if (self.capturing) {
        self.emittedFrameCount++;
        [self sendEventWithName:@"PocketAudioFrame" body:@{ @"data": base64, @"level": @(level) }];
      }
    });
  }
}

RCT_REMAP_METHOD(liveAudioDiagnostics,
                 liveAudioDiagnosticsWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  (void)reject;
  AVAudioFormat *format = self.captureFormat;
  resolve(@{
    @"engineRunning": @(self.engine.isRunning),
    @"capturing": @(self.capturing),
    @"recordPermission": ([AVAudioSession sharedInstance].recordPermission == AVAudioSessionRecordPermissionGranted ? @"granted" : ([AVAudioSession sharedInstance].recordPermission == AVAudioSessionRecordPermissionDenied ? @"denied" : @"undetermined")),
    @"inputSampleRate": @(format ? format.sampleRate : 0),
    @"inputChannels": @(format ? format.channelCount : 0),
    @"inputFormat": format ? PocketAudioFormatName(format.commonFormat) : @"unavailable",
    @"inputLevel": @(self.lastInputLevel),
    @"tapBuffers": @(self.tapBufferCount),
    @"convertedBuffers": @(self.convertedBufferCount),
    @"convertedFrames": @(self.convertedFrameCount),
    @"emittedFrames": @(self.emittedFrameCount),
    @"echoSuppressedFrames": @(self.echoSuppressedFrames),
    @"conversionErrors": @(self.conversionErrorCount),
    @"emptyConversions": @(self.emptyConversionCount)
  });
}

RCT_EXPORT_METHOD(playPCM:(NSString *)base64)
{
  if (!self.player || !self.engine.isRunning || !base64.length) return;
  NSData *data = [[NSData alloc] initWithBase64EncodedString:base64 options:0];
  if (!data.length) return;
  AVAudioFrameCount frames = (AVAudioFrameCount)(data.length / sizeof(int16_t));
  AVAudioFormat *playFormat = [self.player outputFormatForBus:0];
  AVAudioPCMBuffer *playBuffer = [[AVAudioPCMBuffer alloc] initWithPCMFormat:playFormat frameCapacity:frames];
  if (!playBuffer || !playBuffer.floatChannelData) return;
  playBuffer.frameLength = frames;
  const int16_t *samples = (const int16_t *)data.bytes;
  float *output = playBuffer.floatChannelData[0];
  double sumSquares = 0.0;
  for (AVAudioFrameCount i = 0; i < frames; i++) {
    float sample = (float)samples[i] / 32768.0f;
    sumSquares += (double)sample * (double)sample;
  }
  double rms = frames ? sqrt(sumSquares / (double)frames) : 0.0;
  // Bring Gemini's quiet Live speech up to a stronger speech level. The
  // following soft limiter controls peaks so this extra make-up gain does not
  // hard-clip the iPhone speaker output.
  float targetGain = rms > 0.0001 ? (float)MIN(32.0, 0.78 / rms) : PocketLiveOutputGain;
  targetGain = MAX(PocketLiveOutputGain, targetGain);
  self.playbackGain += (targetGain - self.playbackGain) * 0.25f;
  for (AVAudioFrameCount i = 0; i < frames; i++) {
    float amplified = ((float)samples[i] / 32768.0f) * self.playbackGain * self.liveOutputMultiplier;
    float magnitude = fabsf(amplified);
    if (magnitude > 0.82f) {
      magnitude = 0.82f + 0.18f * tanhf((magnitude - 0.82f) / 0.18f);
      amplified = copysignf(magnitude, amplified);
    }
    output[i] = fmaxf(-1.0f, fminf(1.0f, amplified));
  }
  self.pendingPlaybackBuffers++;
  __weak typeof(self) weakSelf = self;
  [self.player scheduleBuffer:playBuffer completionHandler:^{
    dispatch_async(dispatch_get_main_queue(), ^{
      if (weakSelf.pendingPlaybackBuffers > 0) weakSelf.pendingPlaybackBuffers--;
    });
  }];
}

RCT_EXPORT_METHOD(stopLivePlayback)
{
  self.pendingPlaybackBuffers = 0;
  if (self.player && self.engine.isRunning) {
    [self.player stop];
    [self.player play];
  }
}

RCT_EXPORT_METHOD(stop:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
{
  (void)reject;
  if (self.engine) {
    [self.engine.inputNode removeTapOnBus:0];
    [self.player stop];
    [self.engine stop];
    self.engine = nil;
    self.player = nil;
  }
  self.converter = nil;
  self.captureFormat = nil;
  self.pendingPCM = nil;
  self.pendingPlaybackBuffers = 0;
  self.capturing = NO;
  [[AVAudioSession sharedInstance] setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil];
  resolve(@YES);
}

@end
