//! The app's names, in one place.

/// The app's name, as the window title, the menus and the device list show it. The assistant
/// goes by it too ("Message Emberhut").
pub(crate) const APP_NAME: &str = "Emberhut";

/// The app's id: the macOS bundle id, and the Linux window's application id.
pub(crate) const APP_ID: &str = "com.emberhut.desktop";

/// Where the product as a whole is: a development build says it beside the app's name, as a
/// release says its own (`0.1.0-alpha.1`). One line to change when Emberhut moves on.
pub(crate) const PRODUCT_STAGE: crate::updates::tag::Stage = crate::updates::tag::Stage::Alpha;
