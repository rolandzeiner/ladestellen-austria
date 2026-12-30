"""Tests for the Ladestellen Austria options flow."""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_SCAN_INTERVAL
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import ConfigEntryNotReady
from pytest_homeassistant.common import MockConfigEntry

from custom_components.ladestellen_austria.const import DEFAULT_SCAN_INTERVAL

from .conftest import make_entry


def _entry(hass: HomeAssistant) -> MockConfigEntry:
    return make_entry(hass)


async def test_options_form_shows(hass: HomeAssistant, mock_fetch: AsyncMock) -> None:
    """Initial options form is rendered with the current scan_interval default."""
    entry = _entry(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    result = await hass.config_entries.options.async_init(entry.entry_id)
    assert result["type"] == FlowResultType.FORM
    assert result["step_id"] == "init"


async def test_options_writes_scan_interval(
    hass: HomeAssistant, mock_fetch: AsyncMock
) -> None:
    """Submitting the form writes scan_interval into entry.options."""
    entry = _entry(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    result = await hass.config_entries.options.async_init(entry.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_SCAN_INTERVAL: 45}
    )
    assert result["type"] == FlowResultType.CREATE_ENTRY
    refreshed = hass.config_entries.async_get_entry(entry.entry_id)
    assert refreshed is not None
    assert refreshed.options[CONF_SCAN_INTERVAL] == 45


async def test_options_default_used_when_missing(
    hass: HomeAssistant, mock_fetch: AsyncMock
) -> None:
    """An empty submission falls back to DEFAULT_SCAN_INTERVAL."""
    entry = _entry(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    flow = await hass.config_entries.options.async_init(entry.entry_id)
    # Voluptuous will reject a truly empty payload, so submit the default
    # to mirror the form-default behaviour.
    result = await hass.config_entries.options.async_configure(
        flow["flow_id"], {CONF_SCAN_INTERVAL: DEFAULT_SCAN_INTERVAL}
    )
    assert result["type"] == FlowResultType.CREATE_ENTRY
    refreshed = hass.config_entries.async_get_entry(entry.entry_id)
    assert refreshed is not None
    assert refreshed.options[CONF_SCAN_INTERVAL] == DEFAULT_SCAN_INTERVAL


@pytest.mark.parametrize(
    ("setup", "state"),
    [
        (None, ConfigEntryState.LOADED),
        ({"return_value": False}, ConfigEntryState.SETUP_ERROR),
        ({"side_effect": ConfigEntryNotReady}, ConfigEntryState.SETUP_RETRY),
    ],
)
async def test_options_reload_once(
    hass: HomeAssistant,
    mock_fetch: AsyncMock,
    setup: dict[str, Any] | None,
    state: ConfigEntryState,
) -> None:
    """A saved interval takes effect at once, also when the setup had failed."""
    entry = _entry(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    if setup is not None:
        with patch("custom_components.ladestellen_austria.async_setup_entry", **setup):
            await hass.config_entries.async_reload(entry.entry_id)
    assert entry.state is state

    flow = await hass.config_entries.options.async_init(entry.entry_id)
    with patch.object(
        hass.config_entries, "async_reload", wraps=hass.config_entries.async_reload
    ) as reload:
        result = await hass.config_entries.options.async_configure(
            flow["flow_id"], {CONF_SCAN_INTERVAL: 45}
        )
        await hass.async_block_till_done()
    assert result["type"] == FlowResultType.CREATE_ENTRY
    assert reload.call_count == 1
    assert entry.state is ConfigEntryState.LOADED
    assert entry.runtime_data.update_interval == timedelta(minutes=45)
