import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { Box, Button, Paper, styled, Typography, useMediaQuery, useTheme } from '@mui/material';
import Grid from '@mui/material/Grid2';
import { type Theme } from '@mui/material/styles';
import React from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import Decal1Svg from '../images/decal1.svg?raw';
import Decal2DarkSvg from '../images/decal2-dark.svg?raw';
import Decal2DarkHCSvg from '../images/decal2-darkhc.svg?raw';
import Decal2Svg from '../images/decal2.svg?raw';

import type { SystemStyleObject } from '@mui/system';

type ResponsiveImage = { avif: string; url: string };

const BackgroundImage: ResponsiveImage = {
  avif: new URL('../images/background-hero.avif?no-inline', import.meta.url).href,
  url: new URL('../images/background-hero.webp?no-inline', import.meta.url).href,
};
const MobileBackgroundImage: ResponsiveImage = {
  avif: new URL('../images/background-mobile.avif?no-inline', import.meta.url).href,
  url: new URL('../images/background-mobile.webp?no-inline', import.meta.url).href,
};
const FacilityImage: ResponsiveImage = {
  avif: new URL('../images/facility.avif?no-inline', import.meta.url).href,
  url: new URL('../images/facility.webp?no-inline', import.meta.url).href,
};
const GreenSwirl1Image: ResponsiveImage = {
  avif: new URL('../images/green-swirl1.avif?no-inline', import.meta.url).href,
  url: new URL('../images/green-swirl1.webp?no-inline', import.meta.url).href,
};
const GreenSwirl2Image: ResponsiveImage = {
  avif: new URL('../images/green-swirl2.avif?no-inline', import.meta.url).href,
  url: new URL('../images/green-swirl2.webp?no-inline', import.meta.url).href,
};

// ?raw on SVGs tells Vite to skip the URL/file handling and instead give
// the file contents as a plain string at build time
const svgToDataUri = (svg: string): string => `data:image/svg+xml,${encodeURIComponent(svg)}`;

const Decal1Image = svgToDataUri(Decal1Svg);
const Decal2Image = svgToDataUri(Decal2Svg);
const Decal2DarkImage = svgToDataUri(Decal2DarkSvg);
const Decal2DarkHCImage = svgToDataUri(Decal2DarkHCSvg);

function imageBackground({ avif, url }: ResponsiveImage, overlay?: string): SystemStyleObject<Theme> {
  const fallbackUrl = `url(${url})`;
  const layers = overlay ? `, url(${overlay})` : '';
  return {
    backgroundImage: fallbackUrl + layers,
    '@supports (background-image: image-set(url("image.avif") type("image/avif")))': {
      backgroundImage: `image-set(url(${avif}) type("image/avif"), ${fallbackUrl} type("image/webp"))${layers}`,
    },
  };
}

const backgroundTitleStyles = {
  color: '#FFFFFF',
  margin: 'auto',
  fontSize: '48px',
  fontWeight: 'lighter',
  textAlign: 'center',
};

const backgroundTitleStylesMobile = {
  ...backgroundTitleStyles,
  fontSize: '32px',
  marginLeft: '8px',
  marginRight: '8px',
};

const paperStyles = {
  borderRadius: '4px',
  marginBottom: 2,
  height: '100%',
  width: '100%',
};

const paperContentStyles = {
  padding: 2,
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'flex-start',
  height: '100%',
  boxSizing: 'border-box',
};

const PaperHeading = styled(Typography)(({ theme }) => ({
  fontWeight: 'bold',
  fontSize: '24px',
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  color: (theme as any).colours?.homepage?.heading,
  marginBottom: theme.spacing(2),
}));

const PaperDescription = styled(Typography)(({ theme }) => ({
  textAlign: 'left',
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  color: (theme as any).colours?.contrastGrey,
  marginBottom: theme.spacing(2),
}));

const BluePaperHeading = styled(Typography)(({ theme }) => ({
  fontWeight: 'bold',
  fontSize: '24px',
  color: '#FFFFFF',
  marginBottom: theme.spacing(2),
}));

interface BrowseDecalProps {
  decal2Image: string;
  decal2DarkImage: string;
  decal2DarkHCImage: string;
}

const BrowseDecal = styled('div', {
  shouldForwardProp: (prop) => prop !== 'decal2Image' && prop !== 'decal2DarkImage' && prop !== 'decal2DarkHCImage',
})<BrowseDecalProps>(({ theme, decal2Image, decal2DarkImage, decal2DarkHCImage }) => ({
  backgroundImage:
    theme.palette.mode === 'light'
      ? `url(${decal2Image})`
      : // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (theme as any).colours?.type === 'default'
        ? `url(${decal2DarkImage})`
        : `url(${decal2DarkHCImage})`,
  backgroundRepeat: 'no-repeat',
  backgroundPosition: 'top left',
  backgroundSize: 'auto 100%',
  height: '100%',
}));

const Homepage = (): React.ReactElement => {
  const [t] = useTranslation();
  const theme = useTheme();
  const isViewportMdOrLager = useMediaQuery(theme.breakpoints.up('md'));

  return (
    <div id="fia-homepage">
      <Box
        sx={{
          ...imageBackground(isViewportMdOrLager ? BackgroundImage : MobileBackgroundImage),
          backgroundPosition: 'center 40%',
          backgroundSize: isViewportMdOrLager ? 'auto' : 'cover',
          width: '100%',
          height: 250,
        }}
      >
        <Box
          sx={{
            ...imageBackground(GreenSwirl1Image, Decal1Image),
            backgroundRepeat: 'no-repeat',
            backgroundPosition: 'top left, top right',
            width: '100%',
            height: 250,
          }}
        >
          <Box
            sx={{
              position: 'relative',
              left: '50%',
              top: '45px',
              transform: 'translate(-50%)',
            }}
          >
            <Typography variant="h2" sx={isViewportMdOrLager ? backgroundTitleStyles : backgroundTitleStylesMobile}>
              <Trans i18nKey="home-page.title_line1">
                <strong>Data reduction</strong> and <strong>processing</strong>
              </Trans>
            </Typography>
            <Typography variant="h2" sx={isViewportMdOrLager ? backgroundTitleStyles : backgroundTitleStylesMobile}>
              <Trans i18nKey="home-page.title_line2">
                for <strong>large-scale</strong> science facilities
              </Trans>
            </Typography>
          </Box>
        </Box>
      </Box>
      <Box
        sx={{
          transform: 'translate(0px, -20px)',
          marginLeft: isViewportMdOrLager ? '8%' : '8px',
          marginRight: isViewportMdOrLager ? '8%' : '8px',
        }}
      >
        <Paper sx={paperStyles} elevation={1}>
          <Grid container style={{ height: '100%' }}>
            <Grid
              size={{
                xs: 12,
                md: 6,
              }}
            >
              <Box className="tour-homepage-overview" sx={paperContentStyles}>
                <Typography
                  variant="h3"
                  sx={(theme: Theme) => ({
                    fontWeight: 'bold',
                    fontSize: '32px',
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    color: (theme as any).colours?.homepage?.heading,
                    marginBottom: theme.spacing(2),
                  })}
                >
                  {t('Reduce and perform basic analysis remotely from a clean web interface')}
                </Typography>
                <PaperDescription variant="body1">
                  {t(
                    'Large scale facilities, such as synchrotrons, neutron and muon sources, lasers and accelerators, generate vast amounts of data that need to be managed in an efficient way, supporting data ingestion for long-term storage and archival, as well as data analysis and data publication workflows.'
                  )}
                </PaperDescription>
                <PaperDescription variant="body1">
                  <Trans i18nKey="home-page.browse.description2">
                    <strong>Flexible Interactive Automation (FIA)</strong> focuses on providing scientists an interface
                    to perform automatic reductions for beamline instruments from the web.
                  </Trans>
                </PaperDescription>
                <Box marginTop="16px" marginBottom="8px">
                  <Button
                    sx={{
                      ...imageBackground(GreenSwirl1Image),
                      backgroundRepeat: 'no-repeat',
                      backgroundPosition: 'top left',
                      backgroundSize: '100%',
                      height: '120%',
                    }}
                    color="primary"
                    variant="contained"
                    component={Link}
                    to="/reduction-history"
                    data-testid="browse-button"
                  >
                    {t("View FIA's data reductions")}
                  </Button>
                </Box>
              </Box>
            </Grid>
            {isViewportMdOrLager && (
              <Grid
                size={{
                  md: 6,
                }}
              >
                <Box
                  sx={{
                    ...imageBackground(FacilityImage),
                    backgroundRepeat: 'no-repeat',
                    backgroundPosition: 'bottom right',
                    backgroundSize: 'cover',
                    width: '100%',
                    height: '100%',
                    borderRadius: '4px',
                  }}
                >
                  <BrowseDecal
                    decal2Image={Decal2Image}
                    decal2DarkImage={Decal2DarkImage}
                    decal2DarkHCImage={Decal2DarkHCImage}
                  />
                </Box>
              </Grid>
            )}
          </Grid>
        </Paper>
        <Grid container spacing={2}>
          <Grid
            size={{
              xs: 12,
              md: 4,
            }}
          >
            <Paper sx={{ ...paperStyles, backgroundColor: '#003088' }} elevation={1}>
              <Box
                sx={{
                  ...imageBackground(GreenSwirl2Image),
                  backgroundRepeat: 'no-repeat',
                  backgroundPosition: 'top right',
                  backgroundSize: 'auto 100%',
                  height: '100%',
                }}
              >
                <Box className="tour-homepage-instruments" sx={paperContentStyles}>
                  <BluePaperHeading variant="h4">
                    {t("Browse a list of ISIS Neutron and Muon Source's instruments on the FIA platform")}
                  </BluePaperHeading>
                  <Box marginTop="auto">
                    <Button
                      color="primary"
                      variant="contained"
                      component={Link}
                      to="/isis-instruments"
                      data-testid="browse-button"
                    >
                      {t('Browse instruments')}
                    </Button>
                  </Box>
                </Box>
              </Box>
            </Paper>
          </Grid>
          <Grid
            size={{
              xs: 12,
              md: 4,
            }}
          >
            <Paper sx={paperStyles} elevation={1}>
              <Box className="tour-homepage-neutron-muon" sx={paperContentStyles}>
                <PaperHeading variant="h4">{t('ISIS Neutron and Muon Source')}</PaperHeading>
                <PaperDescription variant="body1">
                  {t(
                    'World-leading centre for research giving unique insights into the properties of materials on the atomic scale.'
                  )}
                </PaperDescription>
                <Box marginTop="auto">
                  <a href="https://www.isis.stfc.ac.uk/Pages/About.aspx" target="_blank" rel="noopener noreferrer">
                    <Button
                      color="primary"
                      variant="contained"
                      data-testid="facility-button"
                      startIcon={<OpenInNewIcon />}
                    >
                      {t('Read more')}
                    </Button>
                  </a>
                </Box>
              </Box>
            </Paper>
          </Grid>
          <Grid
            size={{
              xs: 12,
              md: 4,
            }}
          >
            <Paper sx={paperStyles} elevation={1}>
              <Box className="tour-homepage-learn-more" sx={paperContentStyles}>
                <PaperHeading variant="h4">{t('Learn more')}</PaperHeading>
                <PaperDescription variant="body1">
                  {t(
                    "Read more info about ISIS's Target Stations 1 and 2, and learn about instruments by their scientific technique."
                  )}
                </PaperDescription>
                <Box marginTop="auto">
                  <a
                    href="https://www.isis.stfc.ac.uk/Pages/Instruments.aspx"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Button
                      color="primary"
                      variant="contained"
                      data-testid="browse-button"
                      startIcon={<OpenInNewIcon />}
                    >
                      {t('Instrument info')}
                    </Button>
                  </a>
                </Box>
              </Box>
            </Paper>
          </Grid>
        </Grid>
      </Box>
    </div>
  );
};

export default Homepage;
