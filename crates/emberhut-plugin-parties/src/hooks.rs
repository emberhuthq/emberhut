//! Microkernel `HookBus` implementations (`before_turn_context` and `after_turn`)
//! for `PartiesPlugin`.

use emberhut_plugin_sdk::{
    AfterTurnHook, BeforeTurnContextHook, ContextFrame, PluginError, TurnCompletedEvent,
    TurnContextInput,
};
use futures_util::future::BoxFuture;

use crate::service::PartiesPluginService;

#[derive(Clone, Debug)]
pub(crate) struct PartiesHooks {
    service: PartiesPluginService,
}

impl PartiesHooks {
    pub(crate) fn new(service: PartiesPluginService) -> Self {
        Self { service }
    }
}

impl BeforeTurnContextHook for PartiesHooks {
    fn before_turn_context<'a>(
        &'a self,
        input: &'a TurnContextInput,
    ) -> BoxFuture<'a, Result<Vec<ContextFrame>, PluginError>> {
        Box::pin(async move { Ok(self.service.before_turn_context_sync(input)) })
    }
}

impl AfterTurnHook for PartiesHooks {
    fn after_turn<'a>(
        &'a self,
        event: &'a TurnCompletedEvent,
    ) -> BoxFuture<'a, Result<(), PluginError>> {
        Box::pin(async move {
            self.service.after_turn_sync(event);
            Ok(())
        })
    }
}
