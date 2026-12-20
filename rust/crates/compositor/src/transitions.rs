//! Transitions that mix the clip before a cut with the clip after it in one shader (a frame item of
//! type `transition`, see frame.rs). Each kind is a `transition(uv)` function after the shared
//! bindings in `shaders/transitions/common.wgsl`. The kinds are ported from GL Transitions (MIT); each
//! shader keeps its author and licence in its header.

/// A transition kind: its id in frame descriptors, its WGSL, and its settings' defaults in order.
pub(crate) struct TransitionKind {
    pub id: &'static str,
    pub source: &'static str,
    pub defaults: &'static [f32],
}

/// Settings a kind can take: two vec4 slots of the uniform buffer.
pub(crate) const MAX_TRANSITION_PARAMS: usize = 8;

const COMMON_SOURCE: &str = include_str!("shaders/transitions/common.wgsl");

/// The kinds, the first drawn for an id this version does not know.
pub(crate) const TRANSITION_KINDS: &[TransitionKind] = &[
    TransitionKind {
        id: "crossfade",
        source: include_str!("shaders/transitions/crossfade.wgsl"),
        defaults: &[],
    },
    // Direction the edge travels (x, y; y down), smoothness.
    TransitionKind {
        id: "wipe",
        source: include_str!("shaders/transitions/wipe.wgsl"),
        defaults: &[-1.0, 0.0, 0.2],
    },
    // Opens (1) or closes (0), smoothness.
    TransitionKind {
        id: "circle",
        source: include_str!("shaders/transitions/circle.wgsl"),
        defaults: &[1.0, 0.3],
    },
    // Blur strength.
    TransitionKind {
        id: "cross-zoom",
        source: include_str!("shaders/transitions/cross_zoom.wgsl"),
        defaults: &[0.4],
    },
    TransitionKind {
        id: "glitch",
        source: include_str!("shaders/transitions/glitch.wgsl"),
        defaults: &[],
    },
    TransitionKind {
        id: "film-burn",
        source: include_str!("shaders/transitions/film_burn.wgsl"),
        defaults: &[],
    },
    // Direction the edge travels (x, y; y down), smoothness.
    TransitionKind {
        id: "warp",
        source: include_str!("shaders/transitions/warp.wgsl"),
        defaults: &[-1.0, 0.0, 0.1],
    },
    // Block size.
    TransitionKind {
        id: "pixelize",
        source: include_str!("shaders/transitions/pixelize.wgsl"),
        defaults: &[0.5],
    },
    // Strength.
    TransitionKind {
        id: "ripple",
        source: include_str!("shaders/transitions/ripple.wgsl"),
        defaults: &[0.5],
    },
    // The burning edge's color.
    TransitionKind {
        id: "burn",
        source: include_str!("shaders/transitions/burn.wgsl"),
        defaults: &[1.0, 0.502, 0.0],
    },
    TransitionKind {
        id: "cube",
        source: include_str!("shaders/transitions/cube.wgsl"),
        defaults: &[],
    },
];

/// The kind called `id`, or the crossfade for an id this version does not know.
pub(crate) fn transition_kind(id: &str) -> &'static TransitionKind {
    TRANSITION_KINDS
        .iter()
        .find(|kind| kind.id == id)
        .unwrap_or(&TRANSITION_KINDS[0])
}

/// The whole WGSL module of a kind: the shared bindings, then its `transition`.
pub(crate) fn transition_shader_source(kind: &TransitionKind) -> String {
    format!("{COMMON_SOURCE}\n{}", kind.source)
}

/// The settings as the shader reads them: `params` in order, a missing or non-finite one at the kind's
/// default (0 past its defaults), and at most `MAX_TRANSITION_PARAMS`.
pub(crate) fn pack_transition_params(kind: &TransitionKind, params: &[f32]) -> [[f32; 4]; 2] {
    let mut packed = [[0.0; 4]; 2];
    for index in 0..MAX_TRANSITION_PARAMS {
        let default = kind.defaults.get(index).copied().unwrap_or(0.0);
        let value = params
            .get(index)
            .copied()
            .filter(|value| value.is_finite())
            .unwrap_or(default);
        packed[index / 4][index % 4] = value;
    }
    packed
}

/// The progress as the shader reads it: 0 to 1, and 0 when it is not a number.
pub(crate) fn clamp_progress(progress: f32) -> f32 {
    if progress.is_finite() {
        progress.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unknown_kind_is_drawn_as_a_crossfade() {
        assert_eq!(transition_kind("wipe").id, "wipe");
        assert_eq!(transition_kind("cube").id, "cube");
        assert_eq!(transition_kind("not-a-kind").id, "crossfade");
        assert_eq!(transition_kind("").id, "crossfade");
    }

    #[test]
    fn missing_or_broken_settings_take_the_kind_defaults() {
        let wipe = transition_kind("wipe");
        assert_eq!(
            pack_transition_params(wipe, &[]),
            [[-1.0, 0.0, 0.2, 0.0], [0.0; 4]]
        );
        assert_eq!(
            pack_transition_params(wipe, &[0.0, 1.0]),
            [[0.0, 1.0, 0.2, 0.0], [0.0; 4]]
        );
        assert_eq!(
            pack_transition_params(wipe, &[f32::NAN, f32::INFINITY, 0.5]),
            [[-1.0, 0.0, 0.5, 0.0], [0.0; 4]]
        );
    }

    #[test]
    fn at_most_eight_settings_reach_the_shader() {
        let values: Vec<f32> = (1..=10).map(|value| value as f32).collect();
        assert_eq!(
            pack_transition_params(transition_kind("glitch"), &values),
            [[1.0, 2.0, 3.0, 4.0], [5.0, 6.0, 7.0, 8.0]]
        );
    }

    #[test]
    fn progress_stays_between_zero_and_one() {
        assert_eq!(clamp_progress(-0.5), 0.0);
        assert_eq!(clamp_progress(0.25), 0.25);
        assert_eq!(clamp_progress(3.0), 1.0);
        assert_eq!(clamp_progress(f32::NAN), 0.0);
    }

    #[test]
    fn every_kind_is_one_transition_function_with_its_licence() {
        let mut ids: Vec<&str> = TRANSITION_KINDS.iter().map(|kind| kind.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), TRANSITION_KINDS.len(), "kind ids are unique");
        for kind in TRANSITION_KINDS {
            assert_eq!(
                kind.source.matches("fn transition(").count(),
                1,
                "{} defines transition once",
                kind.id
            );
            assert!(kind.defaults.len() <= MAX_TRANSITION_PARAMS, "{}", kind.id);
            if kind.id != "crossfade" {
                assert!(
                    kind.source.contains("License: MIT"),
                    "{} keeps its licence",
                    kind.id
                );
            }
            // Each card has its own `sin` of a large number: see `cell_random`.
            assert!(
                !kind.source.contains("fract(sin("),
                "{} looks the same on every graphics card",
                kind.id
            );
            let module = transition_shader_source(kind);
            assert_eq!(module.matches("fn fragment_main(").count(), 1);
        }
    }
}
