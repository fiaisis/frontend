import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFile';
import {
  Box,
  Card,
  CardContent,
  Checkbox,
  Chip,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Radio,
  Select,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import React from 'react';

import { getViewerControlsSx } from './styles';
import { getJobTableChromeColors } from '../jobs/constants';

import type { FileConfig } from '../../lib/types';

interface FileCardProps {
  file: FileConfig;
  fileIndex: number;
  filename: string;
  activeViewerTab: '1d' | '2d';
  selected2DFile: string | null;
  inputMode: 'text' | 'chips';
  onInputModeChange: (mode: 'text' | 'chips') => void;
  onFileToggle: (index: number) => void;
  onDatasetChange: (index: number, datasetPath: string) => void;
  onGemChange: (index: number, gem: NonNullable<FileConfig['gem']>) => void;
  onSelectionChange: (index: number, selections: number[]) => void;
  onSelect2DFile?: (filename: string) => void;
}

const FileCard: React.FC<FileCardProps> = ({
  file,
  fileIndex,
  filename,
  activeViewerTab,
  selected2DFile,
  inputMode,
  onInputModeChange,
  onFileToggle,
  onDatasetChange,
  onGemChange,
  onSelectionChange,
  onSelect2DFile,
}): JSX.Element => {
  const theme = useTheme();
  const viewerChrome = getJobTableChromeColors(theme.palette.mode);
  const isSelected = activeViewerTab === '2d' ? selected2DFile === filename : file.enabled;
  const gem = file.gem;

  return (
    <Card
      variant="outlined"
      sx={{
        ...getViewerControlsSx(theme),
        border: `1px solid ${isSelected ? viewerChrome.accent : viewerChrome.border}`,
        borderRadius: 0,
        backgroundColor: isSelected ? alpha(viewerChrome.accent, 0.08) : viewerChrome.surface,
        boxShadow: isSelected ? `inset 3px 0 0 ${viewerChrome.accent}` : 'none',
      }}
    >
      <CardContent sx={{ p: 1.25, '&:last-child': { pb: 1.25 } }}>
        {/* File selection - checkbox in 1D mode, radio in 2D mode */}
        <FormControlLabel
          control={
            activeViewerTab === '2d' ? (
              <Radio size="small" checked={selected2DFile === filename} onChange={() => onSelect2DFile?.(filename)} />
            ) : (
              <Checkbox size="small" checked={file.enabled} onChange={() => onFileToggle(fileIndex)} />
            )
          }
          label={
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <InsertDriveFileIcon
                fontSize="small"
                sx={{ color: isSelected ? viewerChrome.accent : viewerChrome.text }}
              />
              <Typography
                variant="body2"
                sx={{
                  wordBreak: 'break-all',
                  fontSize: '0.8rem',
                  fontWeight: isSelected ? 600 : 400,
                }}
              >
                {filename}
              </Typography>
            </Box>
          }
          sx={{ m: 0, width: '100%', alignItems: 'flex-start' }}
        />

        {/* File controls - only show in 1D mode if enabled */}
        {activeViewerTab === '1d' && file.enabled && (
          <Box sx={{ mt: 1.5, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            {gem && (
              <ToggleButtonGroup
                size="small"
                exclusive
                fullWidth
                aria-label={`Data selection for ${filename}`}
                value={gem.mode}
                onChange={(_, mode) => mode && onGemChange(fileIndex, { ...gem, mode })}
                sx={{ '& .MuiToggleButton-root': { borderRadius: 0, textTransform: 'none', py: 0.25 } }}
              >
                <ToggleButton value="banks">Banks</ToggleButton>
                <ToggleButton value="dataset">Dataset</ToggleButton>
              </ToggleButtonGroup>
            )}
            {gem?.mode === 'banks' ? (
              <Box
                role="group"
                aria-label={`Detector banks for ${filename}`}
                sx={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(74px, 1fr))',
                  '& .MuiFormControlLabel-root': { m: 0 },
                  '& .MuiCheckbox-root': { p: 0.5 },
                  '& .MuiTypography-root': { fontSize: '0.8rem' },
                }}
              >
                <FormControlLabel
                  sx={{ gridColumn: '1 / -1' }}
                  label="All banks"
                  control={
                    <Checkbox
                      size="small"
                      checked={gem.selected.length === gem.banks.length}
                      indeterminate={gem.selected.length > 0 && gem.selected.length < gem.banks.length}
                      onChange={(_, checked) =>
                        onGemChange(fileIndex, {
                          ...gem,
                          selected: checked ? gem.banks.map((bank) => bank.number) : [],
                        })
                      }
                    />
                  }
                />
                {gem.banks.map(({ number }) => (
                  <FormControlLabel
                    key={number}
                    label={`Bank ${number}`}
                    control={
                      <Checkbox
                        size="small"
                        checked={gem.selected.includes(number)}
                        onChange={(_, checked) =>
                          onGemChange(fileIndex, {
                            ...gem,
                            selected: checked ? [...gem.selected, number] : gem.selected.filter((id) => id !== number),
                          })
                        }
                      />
                    }
                  />
                ))}
              </Box>
            ) : (
              <Box>
                {file.isDiscovered && file.discoveredDatasets && file.discoveredDatasets.length > 0 ? (
                  // Show dropdown for discovered datasets
                  <FormControl fullWidth size="small">
                    <InputLabel id={`dataset-select-label-${fileIndex}`}>
                      Dataset ({file.discoveredDatasets.length} found)
                    </InputLabel>
                    <Select
                      labelId={`dataset-select-label-${fileIndex}`}
                      value={file.path || ''}
                      label={`Dataset (${file.discoveredDatasets.length} found)`}
                      onChange={(e) => {
                        if (e.target.value) {
                          onDatasetChange(fileIndex, e.target.value);
                        }
                      }}
                      displayEmpty
                      sx={{
                        fontSize: '0.875rem',
                      }}
                      MenuProps={{
                        slotProps: {
                          paper: {
                            sx: {
                              ...getViewerControlsSx(theme),
                              borderRadius: 0,
                              border: `1px solid ${viewerChrome.border}`,
                              backgroundColor: viewerChrome.surface,
                              boxShadow: 'none',
                            },
                          },
                        },
                      }}
                    >
                      {!file.path && (
                        <MenuItem value="" disabled>
                          <em>Select a dataset</em>
                        </MenuItem>
                      )}
                      {file.discoveredDatasets.map((dataset) => (
                        <MenuItem
                          key={dataset.path}
                          value={dataset.path}
                          sx={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'flex-start',
                            py: 1,
                          }}
                        >
                          <Typography
                            variant="body2"
                            sx={{
                              fontFamily: 'monospace',
                              fontSize: '0.75rem',
                              wordBreak: 'break-all',
                              mb: 0.5,
                            }}
                          >
                            {dataset.path}
                          </Typography>
                          <Box
                            sx={{
                              display: 'flex',
                              gap: 0.5,
                              flexWrap: 'wrap',
                            }}
                          >
                            {dataset.isPrimary && (
                              <Chip
                                label="Primary"
                                size="small"
                                color="success"
                                sx={{ height: 18, fontSize: '0.65rem', fontWeight: 600 }}
                              />
                            )}
                            <Chip
                              label={dataset.shape.join(' × ')}
                              size="small"
                              sx={{ height: 18, fontSize: '0.65rem' }}
                            />
                            <Chip
                              label={dataset.is2D ? '2D' : '1D'}
                              size="small"
                              color={dataset.is2D ? 'secondary' : 'primary'}
                              sx={{ height: 18, fontSize: '0.65rem' }}
                            />
                            <Chip label={dataset.dtype.class} size="small" sx={{ height: 18, fontSize: '0.65rem' }} />
                            {dataset.errorPath && (
                              <Chip
                                label="Supports error bars"
                                size="small"
                                color="info"
                                sx={{ height: 18, fontSize: '0.65rem' }}
                              />
                            )}
                          </Box>
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                ) : file.isDiscovered ? (
                  // Datasets discovered but none found
                  <Box sx={{ textAlign: 'center', py: 2 }}>
                    <Typography variant="caption" sx={{ fontStyle: 'italic' }}>
                      No numeric datasets found
                    </Typography>
                  </Box>
                ) : (
                  // Discovering datasets
                  <Box sx={{ textAlign: 'center', py: 2 }}>
                    <Typography variant="caption" sx={{ fontStyle: 'italic' }}>
                      Discovering datasets...
                    </Typography>
                  </Box>
                )}
              </Box>
            )}
            {/* Selection input - only for 2D datasets being sliced to 1D */}
            {gem?.mode !== 'banks' && file.path && file.selectedDatasetIs2D && (
              <Box>
                {/* Mode toggle */}
                <Box
                  sx={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 1,
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    mb: 1,
                  }}
                >
                  <Typography variant="caption" fontWeight={600}>
                    Slice selection (2D → 1D)
                  </Typography>
                  <ToggleButtonGroup
                    size="small"
                    value={inputMode}
                    exclusive
                    onChange={(_, newMode) => newMode && onInputModeChange(newMode)}
                    aria-label="Slice input mode"
                    sx={{
                      height: 28,
                      '& .MuiToggleButton-root': {
                        borderRadius: 0,
                        borderColor: viewerChrome.border,
                        color: viewerChrome.text,
                        textTransform: 'none',
                        '&:hover': { backgroundColor: viewerChrome.hover },
                        '&.Mui-selected': {
                          color: viewerChrome.accent,
                          backgroundColor: alpha(viewerChrome.accent, 0.12),
                          boxShadow: `inset 0 -2px 0 ${viewerChrome.accent}`,
                        },
                        '&.Mui-selected:hover': { backgroundColor: alpha(viewerChrome.accent, 0.18) },
                        '&:focus-visible': { outline: `2px solid ${viewerChrome.accent}`, outlineOffset: -2 },
                      },
                    }}
                  >
                    <ToggleButton value="text" sx={{ px: 1, py: 0.5, fontSize: '0.75rem' }}>
                      Text
                    </ToggleButton>
                    <ToggleButton value="chips" sx={{ px: 1, py: 0.5, fontSize: '0.75rem' }}>
                      Chips
                    </ToggleButton>
                  </ToggleButtonGroup>
                </Box>

                {/* Text input mode */}
                {inputMode === 'text' && (
                  <TextField
                    size="small"
                    value={file.selection?.join(',') || ''}
                    onChange={(e) => {
                      const value = e.target.value;
                      if (value === '') {
                        onSelectionChange(fileIndex, []);
                      } else {
                        const selections = value
                          .split(',')
                          .map((s) => parseInt(s.trim()))
                          .filter((n) => !isNaN(n) && n >= 0);
                        onSelectionChange(fileIndex, selections);
                      }
                    }}
                    placeholder="7,8"
                    slotProps={{ htmlInput: { 'aria-label': 'Slice indices' } }}
                    fullWidth
                    sx={{
                      '& .MuiInputBase-input': {
                        fontSize: '0.875rem',
                      },
                    }}
                    helperText="Comma-separated slice indices"
                  />
                )}

                {/* Chip-based input mode */}
                {inputMode === 'chips' && (
                  <Box>
                    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mb: 1, minHeight: 32 }}>
                      {(file.selection || []).map((slice, idx) => (
                        <Chip
                          key={idx}
                          label={`Slice ${slice}`}
                          onDelete={() => {
                            const newSelections = file.selection?.filter((_, i) => i !== idx) || [];
                            onSelectionChange(fileIndex, newSelections);
                          }}
                          size="small"
                          sx={{ fontSize: '0.75rem' }}
                        />
                      ))}
                    </Box>
                    <TextField
                      size="small"
                      type="number"
                      placeholder="Add slice"
                      slotProps={{ htmlInput: { min: 0, 'aria-label': 'Add slice' } }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          const input = e.target as HTMLInputElement;
                          const value = parseInt(input.value);
                          if (!isNaN(value) && value >= 0) {
                            const newSelections = [...(file.selection || []), value];
                            onSelectionChange(fileIndex, newSelections);
                            input.value = '';
                          }
                        }
                      }}
                      fullWidth
                      sx={{
                        '& .MuiInputBase-input': {
                          fontSize: '0.875rem',
                        },
                      }}
                      helperText="Press Enter to add slice"
                    />
                  </Box>
                )}
              </Box>
            )}
          </Box>
        )}
      </CardContent>
    </Card>
  );
};

export default FileCard;
