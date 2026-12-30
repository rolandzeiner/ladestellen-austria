"""Tests for the Ladestellen Austria reauth flow."""

from __future__ import annotations

from unittest.mock import AsyncMock, patch

import pytest
from homeassistant import config_entries
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_SCAN_INTERVAL
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import ConfigEntryAuthFailed
from pytest_homeassistant.common import MockConfigEntry

from custom_components.ladestellen_austria.const import (
    CONF_API_KEY,
    CONF_DOMAIN,
    DOMAIN,
)

from .conftest import BASE_ENTRY_DATA


def _entry(hass: HomeAssistant) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        data={**BASE_ENTRY_DATA},
        options={},
        title="Test",
        unique_id="www.meineseite.at:48.21:16.37",
    )
    entry.add_to_hass(hass)
    return entry


async def _start_reauth(hass: HomeAssistant, entry: MockConfigEntry) -> dict:
    """Open the reauth flow and confirm we land on the confirm step."""
    result = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={
            "source": config_entries.SOURCE_REAUTH,
            "entry_id": entry.entry_id,
        },
        data=entry.data,
    )
    assert result["type"] == FlowResultType.FORM
    assert result["step_id"] == "reauth_confirm"
    return result


async def test_reauth_form_shows(hass: HomeAssistant) -> None:
    """Reauth entry-point lands on the confirm form, no error."""
    entry = _entry(hass)
    result = await _start_reauth(hass, entry)
    assert result.get("errors") in (None, {})


async def test_reauth_invalid_api_key(hass: HomeAssistant) -> None:
    """Empty api_key surfaces invalid_api_key without probing."""
    entry = _entry(hass)
    flow = await _start_reauth(hass, entry)
    result = await hass.config_entries.flow.async_configure(
        flow["flow_id"], {CONF_API_KEY: "  ", CONF_DOMAIN: "www.meineseite.at"}
    )
    assert result["type"] == FlowResultType.FORM
    assert result["errors"].get(CONF_API_KEY) == "invalid_api_key"


async def test_reauth_invalid_domain(hass: HomeAssistant) -> None:
    """Garbage domain is rejected before the API probe runs."""
    entry = _entry(hass)
    flow = await _start_reauth(hass, entry)
    result = await hass.config_entries.flow.async_configure(
        flow["flow_id"],
        {CONF_API_KEY: "fresh-key", CONF_DOMAIN: "not-a-hostname"},
    )
    assert result["type"] == FlowResultType.FORM
    assert result["errors"].get(CONF_DOMAIN) == "invalid_domain"


@pytest.mark.parametrize(
    "probe_error",
    ["cannot_connect", "invalid_auth", "domain_mismatch"],
)
async def test_reauth_probe_errors_surface(
    hass: HomeAssistant, probe_error: str
) -> None:
    """All probe-helper error keys propagate to errors['base']."""
    entry = _entry(hass)
    flow = await _start_reauth(hass, entry)
    with patch(
        "custom_components.ladestellen_austria.config_flow._test_api_connection",
        new_callable=AsyncMock,
        return_value=probe_error,
    ):
        result = await hass.config_entries.flow.async_configure(
            flow["flow_id"],
            {CONF_API_KEY: "fresh-key", CONF_DOMAIN: "www.meineseite.at"},
        )
    assert result["type"] == FlowResultType.FORM
    assert result["errors"].get("base") == probe_error


async def test_reauth_success_updates_credentials(
    hass: HomeAssistant, mock_fetch: AsyncMock
) -> None:
    """A successful reauth rewrites api_key + domain on the entry.

    `mock_fetch` is required because reauth reloads the entry, and that
    triggers a coordinator first_refresh that we don't want to hit the
    real upstream API.
    """
    entry = _entry(hass)
    flow = await _start_reauth(hass, entry)
    result = await hass.config_entries.flow.async_configure(
        flow["flow_id"],
        {CONF_API_KEY: "fresh-key", CONF_DOMAIN: "neue-seite.at"},
    )
    await hass.async_block_till_done()
    assert result["type"] == FlowResultType.ABORT
    assert result["reason"] == "reauth_successful"
    refreshed = hass.config_entries.async_get_entry(entry.entry_id)
    assert refreshed is not None
    assert refreshed.data[CONF_API_KEY] == "fresh-key"
    assert refreshed.data[CONF_DOMAIN] == "neue-seite.at"


@pytest.mark.parametrize("setup_failed", [False, True])
@pytest.mark.parametrize("source", ["reauth", "reconfigure"])
async def test_a_new_key_reloads_once(
    hass: HomeAssistant, mock_fetch: AsyncMock, source: str, setup_failed: bool
) -> None:
    """New settings take effect at once, also when the setup had failed on the old.

    The update listener exists only after a successful setup. A flow that
    relies on it alone says "successful" while the entry stays dead.
    """
    entry = _entry(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    if setup_failed:
        with patch(
            "custom_components.ladestellen_austria.async_setup_entry",
            return_value=False,
        ):
            await hass.config_entries.async_reload(entry.entry_id)
        assert entry.state is ConfigEntryState.SETUP_ERROR

    user_input: dict[str, object] = {
        CONF_API_KEY: "fresh-key",
        CONF_DOMAIN: "www.meineseite.at",
    }
    if source == "reauth":
        flow = await entry.start_reauth_flow(hass)
    else:
        flow = await entry.start_reconfigure_flow(hass)
        user_input["location"] = {"latitude": 48.21, "longitude": 16.37}
        user_input[CONF_SCAN_INTERVAL] = 30

    with patch.object(
        hass.config_entries, "async_reload", wraps=hass.config_entries.async_reload
    ) as reload:
        result = await hass.config_entries.flow.async_configure(
            flow["flow_id"], user_input
        )
        await hass.async_block_till_done()
    assert result["reason"] == f"{source}_successful"
    assert reload.call_count == 1
    assert entry.state is ConfigEntryState.LOADED
    assert entry.data[CONF_API_KEY] == "fresh-key"


async def test_confirming_the_stored_key_brings_the_entry_back(
    hass: HomeAssistant, mock_fetch: AsyncMock
) -> None:
    """The form is prefilled, so confirming it unchanged has to work too.

    Home Assistant stops polling for good once E-Control refuses the key.
    When E-Control accepts the same key again, nothing in the entry changes,
    so the update listener stays quiet and only the flow can reload.
    """
    entry = _entry(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    mock_fetch.side_effect = ConfigEntryAuthFailed
    await entry.runtime_data.async_refresh()
    await hass.async_block_till_done()
    assert entry.runtime_data.last_update_success is False
    (flow,) = hass.config_entries.flow.async_progress()

    mock_fetch.side_effect = None
    result = await hass.config_entries.flow.async_configure(
        flow["flow_id"],
        {
            CONF_API_KEY: entry.data[CONF_API_KEY],
            CONF_DOMAIN: entry.data[CONF_DOMAIN],
        },
    )
    await hass.async_block_till_done()
    assert result["reason"] == "reauth_successful"
    assert entry.state is ConfigEntryState.LOADED
    assert entry.runtime_data.last_update_success is True


async def test_reauth_moves_the_unique_id_with_the_domain(
    hass: HomeAssistant, mock_fetch: AsyncMock
) -> None:
    """The registered domain is part of the unique_id, so it moves with it.

    Left behind, the entry would keep an id that no longer follows the
    formula, and a second entry for the new domain at the same place would
    not be recognised as a duplicate.
    """
    entry = _entry(hass)
    flow = await _start_reauth(hass, entry)
    result = await hass.config_entries.flow.async_configure(
        flow["flow_id"],
        {CONF_API_KEY: "fresh-key", CONF_DOMAIN: "neue-seite.at"},
    )
    await hass.async_block_till_done()
    assert result["reason"] == "reauth_successful"
    refreshed = hass.config_entries.async_get_entry(entry.entry_id)
    assert refreshed is not None
    assert refreshed.unique_id == "neue-seite.at:48.21:16.37"


async def test_reauth_refuses_a_domain_another_entry_holds(
    hass: HomeAssistant, mock_fetch: AsyncMock
) -> None:
    """Two entries must not end up on the same domain and location."""
    entry = _entry(hass)
    other = MockConfigEntry(
        domain=DOMAIN,
        data={**BASE_ENTRY_DATA, CONF_DOMAIN: "neue-seite.at"},
        title="Other",
        unique_id="neue-seite.at:48.21:16.37",
    )
    other.add_to_hass(hass)
    flow = await _start_reauth(hass, entry)
    result = await hass.config_entries.flow.async_configure(
        flow["flow_id"],
        {CONF_API_KEY: "fresh-key", CONF_DOMAIN: "neue-seite.at"},
    )
    assert result["type"] == FlowResultType.ABORT
    assert result["reason"] == "already_configured"
    unchanged = hass.config_entries.async_get_entry(entry.entry_id)
    assert unchanged is not None
    assert unchanged.data[CONF_DOMAIN] == "www.meineseite.at"
    assert unchanged.unique_id == "www.meineseite.at:48.21:16.37"
