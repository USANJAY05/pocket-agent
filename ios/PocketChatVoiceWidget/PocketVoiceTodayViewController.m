#import "PocketVoiceTodayViewController.h"

@interface PocketVoiceTodayViewController ()
@property(nonatomic, strong) UIButton *voiceButton;
@end

@implementation PocketVoiceTodayViewController

- (void)viewDidLoad
{
  [super viewDidLoad];
  self.view.backgroundColor = [UIColor colorWithRed:0.075 green:0.082 blue:0.098 alpha:1.0];
  self.preferredContentSize = CGSizeMake(0, 76);

  UILabel *title = [[UILabel alloc] initWithFrame:CGRectZero];
  title.translatesAutoresizingMaskIntoConstraints = NO;
  title.text = @"Package Agent";
  title.textColor = UIColor.whiteColor;
  title.font = [UIFont systemFontOfSize:15 weight:UIFontWeightSemibold];

  self.voiceButton = [UIButton buttonWithType:UIButtonTypeSystem];
  self.voiceButton.translatesAutoresizingMaskIntoConstraints = NO;
  self.voiceButton.backgroundColor = [UIColor colorWithRed:0.24 green:0.31 blue:0.45 alpha:1.0];
  self.voiceButton.layer.cornerRadius = 12;
  [self.voiceButton setTitle:@"🎙  Start voice typing" forState:UIControlStateNormal];
  [self.voiceButton setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];
  self.voiceButton.titleLabel.font = [UIFont systemFontOfSize:14 weight:UIFontWeightMedium];
  [self.voiceButton addTarget:self action:@selector(openVoiceTyping) forControlEvents:UIControlEventTouchUpInside];

  [self.view addSubview:title];
  [self.view addSubview:self.voiceButton];
  [NSLayoutConstraint activateConstraints:@[
    [title.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:16],
    [title.topAnchor constraintEqualToAnchor:self.view.topAnchor constant:10],
    [self.voiceButton.leadingAnchor constraintEqualToAnchor:title.trailingAnchor constant:12],
    [self.voiceButton.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-12],
    [self.voiceButton.centerYAnchor constraintEqualToAnchor:title.centerYAnchor],
    [self.voiceButton.heightAnchor constraintEqualToConstant:42],
    [title.widthAnchor constraintGreaterThanOrEqualToConstant:85],
  ]];
}

- (void)openVoiceTyping
{
  NSURL *url = [NSURL URLWithString:@"pocketchat://voice-typing"];
  [self.extensionContext openURL:url completionHandler:^(BOOL success) {
    if (!success) NSLog(@"Package Agent voice widget could not open its containing app.");
  }];
}

- (void)widgetPerformUpdateWithCompletionHandler:(void (^)(NCUpdateResult))completionHandler
{
  completionHandler(NCUpdateResultNewData);
}

@end
